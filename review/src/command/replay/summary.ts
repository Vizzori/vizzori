import type {
  Replayed,
  ReplayedPullRequest,
  ReplayStop,
} from "../../replay/replay.ts";
import type { PastRun } from "../../replay/results.ts";
import { count, dollars, indent, priceOf } from "../report.ts";

/** What a replay found out so far. All of it is counted from the records. */
export function summaryOf(
  { pullRequests, added }: Replayed,
  runs: number,
): string {
  const counted = pullRequests.map((one) => ({
    ...one,
    // A folder may hold more runs than were asked for now.
    runs: one.runs.slice(0, runs),
  }));
  const all = counted.flatMap((one) => one.runs);
  const before = all.length - all.filter((run) => added.includes(run)).length;
  return [
    `${all.length} of ${runs * pullRequests.length} runs happened${before === 0 ? "" : `, ${before} of them before`}.`,
    "",
    ...counted.map((one) => lineOf(one, runs)),
    "",
    ...(all.length === 0 ? [] : [priceOfRun(all)]),
    `This call cost ${priceOf(sum(added))}.`,
    "Nobody has compared the findings with the known bugs yet.",
  ].join("\n");
}

function lineOf(
  { id, knownBugs, runs }: ReplayedPullRequest,
  wanted: number,
): string {
  const found =
    runs.length === 0
      ? ""
      : `, findings ${runs.map(({ findings }) => findings).join(", ")}`;
  const bugs = knownBugs === 0 ? "no known bug" : count(knownBugs, "known bug");
  return `${id}: ${runs.length} of ${wanted} runs${found}; ${bugs}`;
}

function priceOfRun(runs: readonly PastRun[]): string {
  const total = sum(runs);
  const { costKnown } = total;
  const average = Math.round(total.microDollars / runs.length);
  const most = Math.max(...runs.map(({ microDollars }) => microDollars));
  return `A run cost ${priceOf({ microDollars: average, costKnown })} on average and ${priceOf({ microDollars: most, costKnown })} at most.`;
}

function sum(
  runs: readonly PastRun[],
): Pick<PastRun, "microDollars" | "costKnown"> {
  return {
    microDollars: runs.reduce((total, run) => total + run.microDollars, 0),
    costKnown: runs.every((run) => run.costKnown),
  };
}

const AGAIN = "The same command goes on from here.";

/** Nothing when every run that was asked for happened. */
export function whyIncomplete(
  { pullRequests, stop }: Replayed,
  asked: { readonly runs: number; readonly budget: number },
): string | undefined {
  if (stop !== undefined) return `${reasonOf(stop, asked.budget)} ${AGAIN}`;
  return pullRequests.every(({ runs }) => runs.length >= asked.runs)
    ? undefined
    : `some runs did not happen. ${AGAIN}`;
}

function reasonOf(stop: ReplayStop, budget: number): string {
  switch (stop.kind) {
    case "cancelled":
      return "it was stopped.";
    case "budget":
      return `one more run could go over the budget of $${dollars(budget, 2)}.`;
    case "money spent":
      return "the money for the model is spent.";
    case "pass closed":
      return "the other side did not accept the token.";
    case "no record":
      return `its record cannot be stored.\n${indent(stop.problem)}\n`;
  }
}
