import type { KeyMask } from "../../finding/clean/keys.ts";
import type { Change } from "../../git/change/change.ts";
import type { Snapshot } from "../../git/snapshot.ts";
import type { ModelConnection } from "../../model/ask.ts";
import type { RunMeter } from "../../model/meter.ts";
import type { ReviewerDefinition } from "../../reviewer/definition.ts";
import { converse, type ConversationEnd } from "../conversation.ts";
import { readOnlyTools } from "../read-only-tools.ts";
import type { Reading, Reach } from "../tools/answers.ts";
import type { Tool, ToolAnswer } from "../tools/tool.ts";
import { HOW_TO_READ, showChange } from "../material/change-text.ts";
import { filesRead } from "../material/files-read.ts";
import { findingsForm, type ReviewerAnswer } from "./findings-form.ts";

export interface FinderInput {
  readonly definition: ReviewerDefinition;
  readonly change: Change;
  /** The commit under review. The reviewer reads the code around the change there. */
  readonly head: Snapshot;
  /** Hears of each closed file the reviewer wanted to read. */
  readonly onClosed: Reach["onClosed"];
  readonly mask: KeyMask;
}

export interface FinderEnd {
  readonly end: ConversationEnd<ReviewerAnswer>;
  /** The changed files it has read, whatever the end is. */
  readonly read: readonly string[];
  /** It wanted to read more than its share of the run allows. */
  readonly stoppedEarly: boolean;
}

/**
 * So much of the run is left to the second agent. A finding that nobody verifies is not shown, so
 * without this a reviewer that reads for long is paid for in vain. Our own number, not measured yet.
 */
const FOR_VERIFYING = 1 / 3;

const NO_MORE: ToolAnswer = {
  ok: false,
  over: true,
  text: `This review has no room left for reading. Nothing more will be read. Answer now with the defects you
have found so far. Report what you could not check, too, with a low confidence, and name the files you
still wanted to read as missing.`,
};

/** The same tools, until too little of the run would be left for verifying. */
function whileEnoughIsLeft(
  tools: readonly Tool[],
  meter: RunMeter,
  onStop: () => void,
): readonly Tool[] {
  return tools.map((tool) => ({
    ...tool,
    run: async (input, signal) => {
      if (meter.leaves(FOR_VERIFYING)) return tool.run(input, signal);
      onStop();
      return NO_MORE;
    },
  }));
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

Point each finding at lines you see in the diff, here or through read_diff. A finding about any other line is thrown away. When
the failure shows somewhere else, point at the changed lines that cause it, and name the other place
in the problem.

Report a defect you are not sure of, too, and say so with a low confidence. Do not leave it out, and do
not make it sound certain. When you find no defect, answer with an empty list.

When you cannot judge something with what you have, say in "missing" what you lack. Look with your tools
first, and name only what they cannot give you. Say what you need and why, not who should get it or how:
that is decided elsewhere. When you had all you needed, leave that list empty.

You get no description of the change, and nothing can be run. That is always so, so do not name it as
missing by itself. Name "intent" or "run" only when a particular line looks wrong and only that would
settle it, and say which line.
`.trim();

function systemText({ task }: ReviewerDefinition): string {
  return `${task}\n\n${HOW_TO_ANSWER}`;
}

/** All a reviewer is told before it sees a change, besides its tools. */
export function toldToFinder(
  definition: ReviewerDefinition,
): readonly unknown[] {
  return [systemText(definition), findingsForm(definition.kinds).schema];
}

/** Asks one reviewer about one change. */
export async function proposeFindings(
  connection: ModelConnection,
  { definition, change, head, onClosed, mask }: FinderInput,
  meter: RunMeter,
): Promise<FinderEnd> {
  const readings: Reading[] = [];
  const diffs = new Set<string>();
  let stoppedEarly = false;
  const { text, whole } = showChange(change, mask);
  const end = await converse(
    connection,
    {
      model: definition.model,
      effort: definition.effort,
      maxTokens: MAX_ANSWER_TOKENS,
      system: systemText(definition),
      texts: [`The change under review:\n\n${text}`],
      tools: whileEnoughIsLeft(
        readOnlyTools(head, change.files, {
          closed: change.closed,
          onRead: (reading) => readings.push(reading),
          onDiffRead: (path) => diffs.add(path),
          onClosed,
          mask,
        }),
        meter,
        () => (stoppedEarly = true),
      ),
      form: findingsForm(definition.kinds),
      mask,
    },
    meter,
  );
  return {
    end,
    read: filesRead(change, whole, { readings, diffs }),
    stoppedEarly,
  };
}
