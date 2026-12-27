import { readFile } from "node:fs/promises";
import { KINDS, type Kind } from "../finding/finding.ts";
import type { RunLimits } from "../model/meter.ts";
import { modelNamed } from "../model/prices.ts";
import { EFFORTS, type Effort } from "../model/question.ts";
import {
  objectOf,
  oneOf,
  someOf,
  TEXT,
  WHOLE_NUMBER,
  type Check,
  type Shape,
} from "../shape/shape.ts";
import { parseFile, refused, type Refused } from "./definition-file.ts";

/** Who is asked, and what for. */
export interface AgentDefinition {
  readonly id: string;
  /** The exact model. The file may call it by an alias. */
  readonly model: string;
  readonly effort: Effort;
  readonly task: string;
}

/** A reviewer without the agent that verifies its findings. */
interface OwnDefinition extends AgentDefinition {
  readonly kinds: readonly Kind[];
  /** Patterns. One that begins with `!` leaves files out. */
  readonly paths: readonly string[];
  readonly maxFindings: number;
  /** For the whole run, verification included. */
  readonly limits: RunLimits;
  readonly mode: "on" | "off";
}

/** A reviewer as the release ships it: what it is told, what it may report, and its limits. */
export interface ReviewerDefinition extends OwnDefinition {
  readonly verifier: AgentDefinition;
}

/** Everything but the texts. They are long, and the hash of the instructions names them. */
export type ReviewerSettings = Omit<ReviewerDefinition, "task" | "verifier"> & {
  readonly verifier: Omit<AgentDefinition, "task">;
};

export function settingsOf(definition: ReviewerDefinition): ReviewerSettings {
  const { task: _task, verifier, ...own } = definition;
  const { task: _other, ...settings } = verifier;
  return { ...own, verifier: settings };
}

export type Read<T> = { readonly ok: true; readonly definition: T } | Refused;

/** The reviewers of this release. Nothing under review can change them. */
export async function readDefinition(
  id: "bugs",
): Promise<Read<ReviewerDefinition>> {
  const own = parseDefinition(await textOf(id));
  if (!own.ok) return own;
  const verifier = parseVerifier(await textOf("verify"));
  if (!verifier.ok) return refused(`verify: ${verifier.problem}`);
  return {
    ok: true,
    definition: { ...own.definition, verifier: verifier.definition },
  };
}

function textOf(id: string): Promise<string> {
  const file = new URL(`../../reviewers/${id}.md`, import.meta.url);
  return readFile(file, "utf8");
}

export function parseVerifier(text: string): Read<AgentDefinition> {
  const read = parseFile(text, AGENT_FIELDS);
  if (!read.ok) return read;
  const { fields, task } = read;
  const model = modelNamed(fields.model);
  return model === undefined
    ? unknownModel(fields.model)
    : { ok: true, definition: { ...fields, model, task } };
}

export function parseDefinition(text: string): Read<OwnDefinition> {
  const read = parseFile(text, FIELDS);
  if (!read.ok) return read;
  const { fields, task } = read;
  const { id, effort, kinds, paths, maxFindings, limits, mode } = fields;
  const model = modelNamed(fields.model);
  if (model === undefined) return unknownModel(fields.model);
  return {
    ok: true,
    definition: {
      id,
      model,
      effort,
      kinds,
      paths,
      maxFindings,
      limits: {
        turns: limits.turns,
        timeMs: limits.minutes * 60_000,
        microDollars: Math.round(limits.usdPerRun * 1_000_000),
      },
      mode,
      task,
    },
  };
}

function unknownModel(name: string): Refused {
  return refused(`model: ${name} is not in the price table`);
}

type Empty = undefined | null | readonly never[];

type AgentFields = Omit<AgentDefinition, "task">;

interface Fields extends AgentFields {
  readonly kinds: readonly Kind[];
  readonly paths: readonly string[];
  readonly maxFindings: number;
  readonly limits: {
    readonly usdPerRun: number;
    readonly minutes: number;
    readonly turns: number;
  };
  readonly mode: "on" | "off";
  readonly skills: Empty;
  readonly ladder: Empty;
}

const DOLLARS: Check<number> = {
  called: "a number of dollars above zero",
  holds: (value): value is number =>
    typeof value === "number" && Number.isFinite(value) && value > 0,
};

/** A field that has its place and no meaning yet. A value would be ignored, so it is refused. */
const NOT_YET: Check<Empty> = {
  called: "empty: nothing works with it yet",
  holds: (value): value is Empty =>
    value === undefined ||
    value === null ||
    (Array.isArray(value) && value.length === 0),
};

const AGENT_FIELDS: Shape<AgentFields> = {
  id: TEXT,
  model: TEXT,
  effort: oneOf(EFFORTS),
};

const FIELDS: Shape<Fields> = {
  ...AGENT_FIELDS,
  kinds: someOf(oneOf(KINDS)),
  paths: someOf(TEXT),
  maxFindings: WHOLE_NUMBER,
  limits: objectOf({
    usdPerRun: DOLLARS,
    minutes: WHOLE_NUMBER,
    turns: WHOLE_NUMBER,
  }),
  mode: oneOf(["on", "off"]),
  skills: NOT_YET,
  ladder: NOT_YET,
};
