import type { Flow } from "../flow.ts";
import {
  branchOf,
  type Entry,
  type Limit,
  type Run,
  type Terms,
} from "../journal.ts";
import { canPass, costOf, endOf, termsOf } from "./reading.ts";

/** Without a limit there is no way to say whether it fits. `lackOf` has looked for it before. */
export function limitOf(run: Omit<Run, "number">, { limits }: Terms): Limit {
  const limit = limits[branchOf(run)] ?? limits[run.step];
  if (limit === undefined) throw new Error(`no limit for ${branchOf(run)}`);
  return limit;
}

/**
 * What a run counts for: what it cost, and its whole limit as long as that is not known. `hoped` is
 * the best that can still turn out: that those that failed because nobody answered cost nothing.
 */
type Count = "whole" | "hoped";

/** What a step may still set aside: not what is spent or set aside, nor what a later step keeps. */
export function freeFor(
  at: number,
  flow: Flow,
  journal: readonly Entry[],
  count: Count = "whole",
): number {
  const all = termsOf(journal).microDollars;
  let free = all - countedIn(journal, undefined, count);
  for (const { id, keep } of flow.steps.slice(at + 1))
    // What it used of its share is counted already.
    if (keep !== undefined)
      free -= Math.max(
        0,
        Math.floor(all / keep) - countedIn(journal, id, count),
      );
  return free;
}

/** The most a step could ever set aside, when nothing was spent before it. */
export function mostFor(at: number, { steps }: Flow, terms: Terms): number {
  const kept = steps
    .slice(at + 1)
    .map(({ keep }) =>
      keep === undefined ? 0 : Math.floor(terms.microDollars / keep),
    );
  return kept.reduce((left, share) => left - share, terms.microDollars);
}

/** What is spent or set aside, of the whole task or of one step. */
export function countedIn(
  journal: readonly Entry[],
  step?: string,
  count: Count = "whole",
): number {
  let counted = 0;
  for (const entry of journal) {
    if (entry.kind !== "planned") continue;
    const { run, limit } = entry;
    if (step !== undefined && run.step !== step) continue;
    const unknown =
      count === "hoped" && canPass(endOf(run, journal))
        ? 0
        : limit.microDollars;
    counted += costOf(run, journal) ?? unknown;
  }
  return counted;
}
