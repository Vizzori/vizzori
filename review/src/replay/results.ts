import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Selected } from "../finding/finding.ts";
import type { Need } from "../finding/missing.ts";
import { readRecord, type Told } from "../record/read.ts";
import { happened, type Verification } from "../record/record.ts";
import { settingsOf, type ReviewerDefinition } from "../reviewer/definition.ts";
import { isAbsent, shortName } from "./files.ts";

/** What a replay needs to know of one run. */
export interface PastRun {
  /** As its file has it. */
  readonly number: number;
  readonly base: string;
  readonly head: string;
  /** Patterns of the files it could not see. */
  readonly closedPaths: readonly string[];
  readonly happened: boolean;
  /** Those a person would have seen. */
  readonly findings: readonly Selected[];
  /** How many more there were than a review may show. */
  readonly leftOut: number;
  /** What it made of each proposed finding. */
  readonly verdicts: readonly Verification["kind"][];
  /** What it said it lacked. */
  readonly missing: readonly Need[];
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
  definition: ReviewerDefinition,
  instructionsHash: string,
): string {
  const settings = settingsOf(definition);
  const name = shortName([settings, instructionsHash]);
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
    if (isAbsent(error)) return [];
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
    const record = readRecord(await readFile(file, "utf8"));
    if (record === undefined)
      throw new Error(`${file} cannot be read. Move it away, or repair it.`);
    runs.push(runOf(record, Number(number)));
  }
  return { runs, next };
}

export function runOf(record: Told, number: number): PastRun {
  const { base, head, outcome, selection, microDollars, costKnown } = record;
  return {
    number,
    base,
    head,
    // One that does not say it is from before a file could be closed.
    closedPaths: record.settings.closedPaths ?? [],
    happened: happened(outcome.kind),
    findings: selection.shown,
    leftOut: selection.leftOut.length,
    verdicts: record.findings.map(({ verification }) => verification.kind),
    missing: (record.missing ?? []).map(({ what }) => what),
    microDollars,
    costKnown,
  };
}
