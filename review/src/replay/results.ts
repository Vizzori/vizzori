import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { happened, type Outcome } from "../record/record.ts";
import type { ReviewerDefinition } from "../reviewer/definition.ts";
import { fits, oneOf, TEXT, type Shape } from "../shape/shape.ts";

/** What a replay needs to know of one run. */
export interface PastRun {
  readonly base: string;
  readonly head: string;
  readonly happened: boolean;
  readonly findings: number;
  readonly microDollars: number;
  readonly costKnown: boolean;
}

/** Runs of one pull request, and the number the next one gets. */
export interface PastRuns {
  readonly runs: readonly PastRun[];
  readonly next: number;
}

/**
 * Every reviewer has a folder of its own for results. With another word in its task, another model
 * or another limit it is another reviewer, so what two of them found is never counted together.
 */
export function folderFor(
  { task: _task, ...settings }: ReviewerDefinition,
  instructionsHash: string,
): string {
  const name = createHash("sha256")
    .update(JSON.stringify([settings, instructionsHash]))
    .digest("hex")
    .slice(0, 12);
  return `${settings.id}-${settings.model}-${settings.effort}-${name}`;
}

export function fileFor(id: string, number: number): string {
  return `${id}-${number}.json`;
}

/** Throws for a result that cannot be read: to pass over it would mean to pay for it again. */
export async function readPastRuns(
  folder: string,
  id: string,
): Promise<PastRuns> {
  const names = await readdir(folder).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return [];
    throw error;
  });
  const runs: PastRun[] = [];
  let next = 1;
  for (const name of names) {
    // The number keeps apart `a-1`, the first run of `a`, and `a-1-1`, the first run of `a-1`.
    const [, owner, number, unfinished] =
      /^(.+)-(\d+)\.json(\.unfinished)?$/.exec(name) ?? [];
    if (owner !== id) continue;
    next = Math.max(next, Number(number) + 1);
    if (unfinished !== undefined) continue;
    const file = join(folder, name);
    const run = readRun(await readFile(file, "utf8"));
    if (run === undefined)
      throw new Error(`${file} cannot be read. Move it away, or repair it.`);
    runs.push(run);
  }
  return { runs, next };
}

/** The fields of a record we count with. Whatever else it holds is for a person. */
interface Counted {
  readonly format: 1;
  readonly base: string;
  readonly head: string;
  readonly outcome: { readonly kind: Outcome["kind"] };
  readonly findings: readonly unknown[];
  readonly microDollars: number;
  readonly costKnown: boolean;
}

export function runOf(record: Counted): PastRun {
  const { base, head, outcome, findings, microDollars, costKnown } = record;
  return {
    base,
    head,
    happened: happened(outcome.kind),
    findings: findings.length,
    microDollars,
    costKnown,
  };
}

const KIND = oneOf(["done", "nothing to review", "stopped", "failed"]);

const COUNTED: Shape<Counted> = {
  format: { called: "1", holds: (value): value is 1 => value === 1 },
  base: TEXT,
  head: TEXT,
  outcome: {
    called: "an outcome",
    holds: (value): value is Counted["outcome"] =>
      KIND.holds(fieldsOf(value).get("kind")),
  },
  findings: {
    called: "a list",
    holds: (value): value is readonly unknown[] => Array.isArray(value),
  },
  microDollars: {
    called: "a whole number",
    holds: (value): value is number =>
      typeof value === "number" && Number.isSafeInteger(value) && value >= 0,
  },
  costKnown: {
    called: "true or false",
    holds: (value): value is boolean => typeof value === "boolean",
  },
};

function readRun(text: string): PastRun | undefined {
  const all = fieldsOf(parse(text));
  const counted = Object.fromEntries(
    Object.keys(COUNTED).map((name) => [name, all.get(name)]),
  );
  return fits(counted, COUNTED) ? runOf(counted) : undefined;
}

function fieldsOf(value: unknown): ReadonlyMap<string, unknown> {
  return new Map(
    typeof value === "object" && value !== null ? Object.entries(value) : [],
  );
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Not JSON at all. Nothing is what the caller refuses.
    return undefined;
  }
}
