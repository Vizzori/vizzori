import type { Proposal } from "../../finding/finding.ts";
import type { Change } from "../../git/change/change.ts";
import type { Snapshot } from "../../git/snapshot.ts";
import type { ModelConnection } from "../../model/ask.ts";
import type { RunMeter } from "../../model/meter.ts";
import type { ReviewerDefinition } from "../../reviewer/definition.ts";
import { converse, type ConversationEnd } from "../conversation.ts";
import { readOnlyTools } from "../read-only-tools.ts";
import type { Reading } from "../tools/read-file.ts";
import { HOW_TO_READ, showChange } from "../material/change-text.ts";
import { filesRead } from "../material/files-read.ts";
import { FINDINGS_FORM } from "./findings-form.ts";

export interface FinderInput {
  readonly definition: ReviewerDefinition;
  readonly change: Change;
  /** The commit under review. The reviewer reads the code around the change there. */
  readonly head: Snapshot;
}

export interface FinderEnd {
  /** Nobody has checked the proposals yet. */
  readonly end: ConversationEnd<readonly Proposal[]>;
  /** The changed files it has read, whatever the end is. */
  readonly read: readonly string[];
}

/** Thinking counts, too. An answer that does not fit is a failure, so there is room to spare. */
const MAX_ANSWER_TOKENS = 32_000;

/**
 * What every reviewer is told besides its own task. It is a part of the program, because the check
 * and the form of the answer rely on it.
 */
const HOW_TO_ANSWER = `
You are one step of an automatic review. Your answer goes to a program, which passes each finding on
to a second agent. That agent reads the code itself and decides whether the finding is right.

${HOW_TO_READ}

Point each finding at lines you see in the diff. A finding about any other line is thrown away. When
the failure shows somewhere else, point at the changed lines that cause it, and name the other place
in the problem.

Report a defect you are not sure of, too, and say so with a low confidence. Do not leave it out, and do
not make it sound certain. When you find no defect, answer with an empty list.
`.trim();

function systemText({ task }: ReviewerDefinition): string {
  return `${task}\n\n${HOW_TO_ANSWER}`;
}

/** All a reviewer is told before it sees a change, besides its tools. */
export function toldToFinder(
  definition: ReviewerDefinition,
): readonly unknown[] {
  return [systemText(definition), FINDINGS_FORM.schema];
}

/** Asks one reviewer about one change. */
export async function proposeFindings(
  connection: ModelConnection,
  { definition, change, head }: FinderInput,
  meter: RunMeter,
): Promise<FinderEnd> {
  const readings: Reading[] = [];
  const { text, whole } = showChange(change);
  const end = await converse(
    connection,
    {
      model: definition.model,
      effort: definition.effort,
      maxTokens: MAX_ANSWER_TOKENS,
      system: systemText(definition),
      texts: [`The change under review:\n\n${text}`],
      tools: readOnlyTools(head, (reading) => readings.push(reading)),
      form: FINDINGS_FORM,
    },
    meter,
  );
  return { end, read: filesRead(change, whole, readings) };
}
