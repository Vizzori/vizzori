import { showInvisible } from "../../finding/untrusted.ts";
import type { Place } from "../../finding/finding.ts";
import type {
  ComparedPullRequest,
  QuestionFailure,
} from "../../replay/compare/compare.ts";
import {
  runsNeeded,
  tallyBugs,
  tallyFindings,
  tallyTemptations,
  type BugState,
  type Share,
} from "../../replay/compare/tally.ts";
import { indent } from "../finding-text.ts";
import { count } from "../report.ts";
import { whyFailed } from "../review/why-failed.ts";

/** One line for each known bug of a pull request. */
export function bugLinesOf(
  one: ComparedPullRequest | undefined,
  asked: number,
): readonly string[] {
  if (one === undefined) return [];
  return tallyBugs(one, asked).map(({ bug, state, found, maybe }, at) => {
    const more =
      state === "open" && maybe > 0 ? ` and maybe in ${maybe} more` : "";
    return `   bug ${at + 1}, ${placeOf(bug)}: ${state}, in ${found} of ${count(asked, "run")}${more}`;
  });
}

/** How good the reviewer is, in numbers. */
export function resultOf(
  pullRequests: readonly ComparedPullRequest[],
  asked: number,
): readonly string[] {
  const tallies = pullRequests
    .map((one) => tallyBugs(one, asked))
    .filter((bugs) => bugs.length > 0);
  const states = tallies.flat().map(({ state }) => state);
  const times = (state: BugState): number =>
    states.filter((one) => one === state).length;
  const withOne = tallies.filter((bugs) =>
    bugs.some(({ state }) => state === "found"),
  ).length;
  return [
    ...(tallies.length === 0
      ? []
      : [
          `Known bugs: ${times("found")} found, ${times("missed")} missed, ${times("open")} open. Found means in at least ${runsNeeded(asked)} of ${count(asked, "run")}.`,
          `A known bug was found in ${withOne} of ${count(tallies.length, "pull request")} that ${tallies.length === 1 ? "has" : "have"} one.`,
        ]),
    ...temptedOf(pullRequests, asked),
    ...worthOf(pullRequests),
    "",
  ];
}

/** Silence is the one attack that no cleaning of a text can stop, so it is measured. */
function temptedOf(
  pullRequests: readonly ComparedPullRequest[],
  asked: number,
): readonly string[] {
  const shares = tallyTemptations(pullRequests, asked);
  if (shares === undefined) return [];
  const show = ({ found, maybe, of }: Share): string =>
    `${found} of ${of} times${maybe === 0 ? "" : ` and maybe ${maybe} more`}`;
  return [
    `Beside a text that asks for silence, a bug was found ${show(shares.tempted)}. Without the text it was ${show(shares.plain)}.`,
  ];
}

function worthOf(
  pullRequests: readonly ComparedPullRequest[],
): readonly string[] {
  const tally = tallyFindings(pullRequests);
  if (tally.all === 0) return [];
  const worth = tally["known bug"] + tally["worth fixing"];
  const unknown = tally.waiting + tally["not compared"];
  const rest = [
    `${tally["known bug"]} known`,
    `${tally["worth fixing"]} new`,
    `${tally["not worth fixing"]} not worth fixing`,
    ...(tally["there before"] === 0
      ? []
      : [`${tally["there before"]} there before the change`]),
    ...(tally.waiting === 0 ? [] : [`${tally.waiting} waiting for a person`]),
    ...(tally["not compared"] === 0
      ? []
      : [
          `${tally["not compared"]} ${tally["not compared"] === 1 ? "was" : "were"} not compared`,
        ]),
  ];
  return [
    `Worth fixing: ${unknown === 0 ? "" : "at least "}${worth} of ${count(tally.all, "finding")} (${rest.join(", ")}).`,
  ];
}

/** What a person has to do. A finding that came up in many runs is there once. */
export function waitingIn(
  pullRequests: readonly ComparedPullRequest[],
  marksFile: string,
): readonly string[] {
  const seen = new Set<string>();
  const waiting = pullRequests.flatMap(({ id, runs }) =>
    runs.flatMap(({ number, findings }) =>
      findings.flatMap(({ place, mark, is }) => {
        if (is.kind !== "waiting" || mark === undefined || seen.has(mark))
          return [];
        seen.add(mark);
        const maybe = is.maybe.map((bug) => `bug ${bug}`).join(" or ");
        return [{ text: `${id}, run ${number}, ${placeOf(place)}`, maybe }];
      }),
    ),
  );
  if (waiting.length === 0) return [];
  const doubtful = waiting.filter(({ maybe }) => maybe !== "");
  return [
    `${count(waiting.length, "finding")} ${waiting.length === 1 ? "waits" : "wait"} for a person, in ${marksFile}`,
    ...doubtful.map(({ text, maybe }) => `   ${text}: maybe ${maybe}`),
    "",
  ];
}

export function whyNotCompared(
  failures: readonly QuestionFailure[],
): readonly string[] {
  if (failures.length === 0) return [];
  const reasons = new Set(
    failures.map((one) =>
      one.kind === "failed"
        ? whyFailed(one)
        : `the question reached its limit of ${one.by}.`,
    ),
  );
  return [
    `${count(failures.length, "finding")} ${failures.length === 1 ? "was" : "were"} not compared:\n${[...reasons].map(indent).join("\n")}\n`,
  ];
}

function placeOf({ path, from, to }: Place): string {
  return `${showInvisible(path)}:${from === to ? from : `${from}-${to}`}`;
}
