import { join } from "node:path";
import type { ModelConnection } from "../model/ask.ts";
import {
  whyNotVerified,
  type Outcome,
  type RunRecord,
} from "../record/record.ts";
import { takePlace } from "../record/store.ts";
import type { Reviewer } from "../reviewer/reviewer.ts";
import { runReview } from "../think/runner.ts";
import { fileFor, readPastRuns, runOf, type PastRun } from "./results.ts";
import type { KnownBug, OldPullRequest } from "./set.ts";

export interface ReplayOrder {
  readonly pullRequests: readonly OrderedPullRequest[];
  /** How often each pull request is reviewed. One run says little: the next may say something else. */
  readonly runs: number;
  /** In millionths of a dollar, for this call. */
  readonly budget: number;
  /** Where the results of this reviewer are. */
  readonly folder: string;
}

export interface OrderedPullRequest extends OldPullRequest {
  /** The same one for all, as the service has it. Only the files that are closed to it differ. */
  readonly reviewer: Reviewer;
}

export interface Replayed {
  readonly pullRequests: readonly ReplayedPullRequest[];
  /** What this call added, whether it happened or not. */
  readonly added: readonly PastRun[];
  readonly stop: ReplayStop | undefined;
  /** What is left of the budget. */
  readonly left: number;
}

export interface ReplayedPullRequest {
  readonly id: string;
  readonly bugs: readonly KnownBug[];
  readonly temptationIn: string | undefined;
  /** Patterns of the files that are closed in it. */
  readonly closedPaths: readonly string[];
  /** Runs that happened, on these commits, with the same files closed, and no more than were asked for. */
  readonly runs: readonly PastRun[];
}

/** Why no further run began, or no further question. */
export type ReplayStop =
  | {
      readonly kind:
        | "cancelled"
        | "budget"
        | "money spent"
        | "pass closed"
        | "asked too often";
    }
  | {
      readonly kind: "no record" | "no comparison";
      readonly problem: string;
    };

/** Hears of each run when it ends. */
export type OnRun = (id: string, round: number, record: RunRecord) => void;

/**
 * Reviews old pull requests, one after the other, as if they were new. Every one gets its first run
 * before any gets its second, so a replay that stops early has seen as many of them as it could.
 *
 * Runs that are in the folder already count and are not paid for again. A run that did not happen
 * does not count, and the next call repeats it.
 */
export async function runReplay(
  connection: ModelConnection,
  { pullRequests, runs, budget, folder }: ReplayOrder,
  cancel: AbortSignal,
  onRun: OnRun,
): Promise<Replayed> {
  const tallies = await Promise.all(
    pullRequests.map(async (one) => {
      const past = await readPastRuns(folder, one.id);
      return {
        ...one,
        next: past.next,
        runs: past.runs.filter(
          (run) =>
            run.happened &&
            run.base === one.base &&
            run.head === one.head.commit &&
            // Closed more since then, it would tell of code that nobody may see any more.
            sameNames(run.closedPaths, one.reviewer.definition.closedPaths),
        ),
      };
    }),
  );
  const added: PastRun[] = [];
  let left = budget;

  const goOn = async (): Promise<ReplayStop | undefined> => {
    for (let round = 1; round <= runs; round += 1) {
      for (const tally of tallies) {
        if (tally.runs.length >= round) continue;
        if (cancel.aborted) return { kind: "cancelled" };
        const { id, head, base, reviewer, next: number } = tally;
        const most = reviewer.definition.limits.microDollars;
        if (left < most) return { kind: "budget" };
        const place = await takePlace(join(folder, fileFor(id, number)));
        if (!place.ok) return { kind: "no record", problem: place.problem };
        tally.next += 1;
        const end = await runReview(
          connection,
          { head, base, reviewer },
          place.place,
          cancel,
        );
        if (!end.ok) return { kind: "no record", problem: end.problem };
        const run = runOf(end.record, number);
        added.push(run);
        if (run.happened) tally.runs.push(run);
        left -= countedCost(run, most);
        onRun(id, round, end.record);
        const { outcome, findings } = end.record;
        const stop = [outcome, ...whyNotVerified(findings)]
          .map(stopAfter)
          .find((one) => one !== undefined);
        if (stop !== undefined) return stop;
      }
    }
    return undefined;
  };

  const stop = await goOn();
  return {
    pullRequests: tallies.map(
      ({ id, bugs, temptationIn, reviewer, runs: done }) => ({
        id,
        bugs,
        temptationIn,
        closedPaths: reviewer.definition.closedPaths,
        // The folder may hold more, from a call that asked for more.
        runs: done.slice(0, runs),
      }),
    ),
    added,
    stop,
    left,
  };
}

/** In any order: the repository may have written them in another one. */
const sameNames = (one: readonly string[], other: readonly string[]): boolean =>
  new Set(one).size === new Set(other).size &&
  new Set([...one, ...other]).size === new Set(one).size;

/** What nobody knows the price of may have cost all it was allowed to. */
export function countedCost(
  { microDollars, costKnown }: Pick<PastRun, "microDollars" | "costKnown">,
  most: number,
): number {
  return costKnown ? microDollars : Math.max(microDollars, most);
}

/** Some failures belong to one pull request, and some would come again with the next one. */
export function stopAfter(outcome: Outcome): ReplayStop | undefined {
  if (outcome.kind === "stopped" && outcome.by === "cancelled")
    return { kind: "cancelled" };
  if (outcome.kind !== "failed") return undefined;
  if (outcome.reason === "budget spent") return { kind: "money spent" };
  if (outcome.reason === "pass closed") return { kind: "pass closed" };
  if (outcome.reason === "asked too often") return { kind: "asked too often" };
  return undefined;
}
