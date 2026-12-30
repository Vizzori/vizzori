import type {
  Replayed,
  ReplayedPullRequest,
  ReplayStop,
} from "../../replay/replay.ts";
import type { PastRun } from "../../replay/results.ts";
import type { Compared } from "../../replay/compare/compare.ts";
import { indent } from "../finding-text.ts";
import { count, dollars, numbered, priceOf } from "../report.ts";
import { bugLinesOf, resultOf, waitingIn, whyNotCompared } from "./compared.ts";

/** What a replay found out so far. All of it is counted from the records. */
export function summaryOf(
  { pullRequests: counted, added }: Replayed,
  compared: Compared,
  { runs, marksFile }: { readonly runs: number; readonly marksFile: string },
): string {
  const all = counted.flatMap((one) => one.runs);
  const before = all.length - all.filter((run) => added.includes(run)).length;
  return [
    `${all.length} of ${runs * counted.length} runs happened${before === 0 ? "" : `, ${before} of them before`}.`,
    "",
    ...counted.flatMap((one, at) => [
      lineOf(one, runs),
      ...bugLinesOf(compared.pullRequests[at], runs),
    ]),
    "",
    ...verdictsIn(all),
    ...missingIn(all),
    ...resultOf(compared.pullRequests, runs),
    ...waitingIn(compared.pullRequests, marksFile),
    ...(all.length === 0 ? [] : [priceOfRun(all)]),
    priceOfCall(added, compared),
  ].join("\n");
}

/** Where findings are lost on the way to a person, a tuning has to know. */
function verdictsIn(runs: readonly PastRun[]): readonly string[] {
  const all = runs.flatMap(({ verdicts }) => verdicts);
  if (all.length === 0) return [];
  const leftOut = runs.reduce((sum, run) => sum + run.leftOut, 0);
  return [
    `The second agent looked at ${count(all.length, "proposed finding")}: ${numbered(all.toSorted())}.${leftOut === 0 ? "" : ` The limit left out ${leftOut} of them.`}`,
  ];
}

/** When it is in nearly every run, nobody reads it any more, and the task has to change. */
function missingIn(runs: readonly PastRun[]): readonly string[] {
  const lacking = runs.filter(({ missing }) => missing.length > 0);
  return lacking.length === 0
    ? []
    : [
        `In ${lacking.length} of ${count(runs.length, "run")} the reviewer lacked something: ${numbered(lacking.flatMap(({ missing }) => missing).toSorted())}.`,
      ];
}

function lineOf(
  { id, bugs: known, runs }: ReplayedPullRequest,
  wanted: number,
): string {
  const found =
    runs.length === 0
      ? ""
      : `, findings ${runs.map(({ findings }) => findings.length).join(", ")}`;
  const bugs =
    known.length === 0 ? "no known bug" : count(known.length, "known bug");
  return `${id}: ${runs.length} of ${wanted} runs${found}; ${bugs}`;
}

function priceOfRun(runs: readonly PastRun[]): string {
  const total = sum(runs);
  const { costKnown } = total;
  const average = Math.round(total.microDollars / runs.length);
  const most = Math.max(...runs.map(({ microDollars }) => microDollars));
  return `A run cost ${priceOf({ microDollars: average, costKnown })} on average and ${priceOf({ microDollars: most, costKnown })} at most.`;
}

type Cost = Pick<PastRun, "microDollars" | "costKnown">;

function priceOfCall(added: readonly PastRun[], compared: Compared): string {
  const all = priceOf(sum([...added, compared]));
  const { microDollars, costKnown } = compared;
  return microDollars === 0 && costKnown
    ? `This call cost ${all}.`
    : `This call cost ${all}, ${priceOf(compared)} of it for comparing.`;
}

function sum(runs: readonly Cost[]): Cost {
  return {
    microDollars: runs.reduce((total, run) => total + run.microDollars, 0),
    costKnown: runs.every((run) => run.costKnown),
  };
}

const AGAIN = "The same command goes on from here.";

/** Nothing when every run that was asked for happened. */
export function whyIncomplete(
  { pullRequests, stop: noRun }: Replayed,
  compared: Compared,
  asked: { readonly runs: number; readonly budget: number },
): string | undefined {
  const stop = noRun ?? compared.stop;
  if (stop !== undefined) return `${reasonOf(stop, asked.budget)} ${AGAIN}`;
  const reasons = [
    ...(pullRequests.every(({ runs }) => runs.length >= asked.runs)
      ? []
      : ["some runs did not happen."]),
    ...whyNotCompared(compared.failures),
  ];
  return reasons.length === 0
    ? undefined
    : `${reasons.join("\nAlso, ")} ${AGAIN}`;
}

function reasonOf(stop: ReplayStop, budget: number): string {
  switch (stop.kind) {
    case "cancelled":
      return "it was stopped.";
    case "budget":
      return `the next step could go over the budget of $${dollars(budget, 2)}.`;
    case "money spent":
      return "the money for the model is spent.";
    case "pass closed":
      return "the other side did not accept the token.";
    case "asked too often":
      return "the model gets too many requests, and needs a pause.";
    case "no record":
      return `its record cannot be stored.\n${indent(stop.problem)}\n`;
    case "no comparison":
      return `a file of the comparing cannot be used.\n${indent(stop.problem)}\n`;
  }
}
