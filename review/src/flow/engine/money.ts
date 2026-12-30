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
  let free = all;
  for (const entry of journal)
    if (entry.kind === "planned")
      // Without a word about the price, the whole limit counts as spent.
      free -=
        endOf(entry.run, journal)?.microDollars ?? entry.limit.microDollars;
  for (const { keep } of flow.steps.slice(at + 1))
    if (keep !== undefined) free -= Math.floor(all / keep);
  return free;
}
