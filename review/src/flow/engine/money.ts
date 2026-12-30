import type { Flow } from "../flow.ts";
import {
  branchOf,
  type Entry,
  type Limit,
  type Run,
  type Terms,
} from "../journal.ts";
import { endOf, termsOf } from "./reading.ts";

/** Without a limit there is no way to say whether it fits. `lackOf` has looked for it before. */
export function limitOf(run: Omit<Run, "number">, { limits }: Terms): Limit {
  const limit = limits[branchOf(run)] ?? limits[run.step];
  if (limit === undefined) throw new Error(`no limit for ${branchOf(run)}`);
  return limit;
}

/** What a step may still set aside: not what is spent or set aside, nor what a later step keeps. */
export function freeFor(
  at: number,
  flow: Flow,
  journal: readonly Entry[],
): number {
  const all = termsOf(journal).microDollars;
  let free = all - countedIn(journal);
  for (const { id, keep } of flow.steps.slice(at + 1))
    // What it used of its share is counted already.
    if (keep !== undefined)
      free -= Math.max(0, Math.floor(all / keep) - countedIn(journal, id));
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
export function countedIn(journal: readonly Entry[], step?: string): number {
  let counted = 0;
  for (const entry of journal)
    if (
      entry.kind === "planned" &&
      (step === undefined || entry.run.step === step)
    )
      // Without a word about the price, the whole limit counts as spent.
      counted +=
        endOf(entry.run, journal)?.microDollars ?? entry.limit.microDollars;
  return counted;
}
