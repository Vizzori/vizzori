import { readFile } from "node:fs/promises";
import { parseDocument } from "yaml";
import { KINDS, type Kind } from "../finding/finding.ts";
import type { RunLimits } from "../model/meter.ts";
import { modelNamed } from "../model/prices.ts";
import { EFFORTS, type Effort } from "../model/question.ts";
import {
  fits,
  objectOf,
  oneOf,
  problemWith,
  someOf,
  TEXT,
  WHOLE_NUMBER,
  type Check,
  type Shape,
} from "../shape/shape.ts";

/** A reviewer as the release ships it: what it is told, what it may report, and its limits. */
export interface ReviewerDefinition {
  readonly id: string;
  /** The exact model. The file may call it by an alias. */
  readonly model: string;
  readonly effort: Effort;
  readonly kinds: readonly Kind[];
  /** Patterns. One that begins with `!` leaves files out. */
  readonly paths: readonly string[];
  readonly maxFindings: number;
  readonly limits: RunLimits;
  readonly mode: "on" | "off";
  readonly task: string;
}

export type ReadDefinition =
  | { readonly ok: true; readonly definition: ReviewerDefinition }
  | { readonly ok: false; readonly problem: string };

/** The reviewers of this release. Nothing under review can change them. */
export async function readDefinition(id: "bugs"): Promise<ReadDefinition> {
  const file = new URL(`../../reviewers/${id}.md`, import.meta.url);
  return parseDefinition(await readFile(file, "utf8"));
}

/** Fields in YAML between two lines of `---`, then the task text. */
export function parseDefinition(text: string): ReadDefinition {
  const [, head, task = ""] = /^---\n(.*?)\n---\n(.*)$/s.exec(text) ?? [];
  if (head === undefined)
    return refused("the file must begin with fields between two lines of ---");
  if (task.trim() === "") return refused("the task text is missing");
  const document = parseDocument(head);
  const [mistake] = [...document.errors, ...document.warnings];
  if (mistake !== undefined) return refused(mistake.message);
  const fields: unknown = document.toJS();
  if (!fits(fields, FIELDS))
    return refused(problemWith(fields, FIELDS) ?? "it cannot be read");
  const { id, effort, kinds, paths, maxFindings, limits, mode } = fields;
  const model = modelNamed(fields.model);
  if (model === undefined)
    return refused(`model: ${fields.model} is not in the price table`);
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
      task: task.trim(),
    },
  };
}

function refused(problem: string): ReadDefinition {
  return { ok: false, problem };
}

type Empty = undefined | null | readonly never[];

interface Fields {
  readonly id: string;
  readonly model: string;
  readonly effort: Effort;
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

const FIELDS: Shape<Fields> = {
  id: TEXT,
  model: TEXT,
  effort: oneOf(EFFORTS),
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
