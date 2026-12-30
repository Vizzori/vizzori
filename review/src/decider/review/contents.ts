import { NEVER_SILENT } from "../../finding/finding.ts";
import {
  endOf,
  handedBy,
  resultsOf,
  stopIn,
  termsOf,
  tryIn,
} from "../../flow/engine/reading.ts";
import {
  branchOf,
  type Entry,
  type LeftOut,
  type NotStarted,
  type Outcome,
  type Stopped,
} from "../../flow/journal.ts";
import { verdictOn } from "./programs.ts";

/** What the message about a review has to say, without its words. */
export interface Contents {
  readonly end: "ok" | "partial" | "failed" | "stopped" | "under way";
  /** Who stopped it. A person is there by their id. */
  readonly stopped: Stopped | undefined;
  /** Which try of the task it tells about, of how many, and how long the pause before the next is. */
  readonly tries: {
    readonly number: number;
    readonly of: number;
    readonly nextInMs: number | undefined;
  };
  readonly shown: readonly string[];
  readonly leftOut: readonly LeftOut[];
  /** Not shown, and still named, by the kind alone: a person must hear that there was one. */
  readonly named: readonly { readonly kind: string; readonly why: string }[];
  /** What did not happen, or only in part, by the name of its branch. */
  readonly gaps: readonly {
    readonly branch: string;
    readonly why: string;
    /** When it can never start: what it may cost, and the most there is for it. */
    readonly money?: NotStarted["money"];
  }[];
  /** How many runs worked for each reviewer. */
  readonly runs: Readonly<Record<string, number>>;
}

export function contentsOf(journal: readonly Entry[]): Contents {
  const shown = handedBy("select", journal).map(({ item }) => item);
  // From the reviewers on: what never got through a later step has no other trace.
  const found = Map.groupBy(
    [...handedBy("look", journal), ...handedBy("sort", journal)],
    ({ item }) => item,
  );
  const why = new Map(
    [...leftOutBy("sort", journal), ...leftOutBy("select", journal)].map(
      (one) => [one.item, one.why],
    ),
  );
  const leftOut = [...found.keys()]
    .filter((item) => !shown.includes(item))
    .map((item) => ({
      item,
      why: why.get(item) ?? whyNotShown(item, journal),
    }));
  const now = tryIn(journal);
  const closed = journal.find((entry) => entry.kind === "closed");
  return {
    end: closed?.end ?? "under way",
    stopped: stopIn(journal),
    tries: {
      number: now.number,
      of: termsOf(journal).pausesMs.length + 1,
      nextInMs: stopIn(journal) ? undefined : now.waits?.pauseMs,
    },
    shown,
    leftOut,
    named: leftOut.flatMap(({ item, why: reason }) =>
      NEVER_SILENT.filter((kind) =>
        found.get(item)?.some(({ about }) => about === kind),
      ).map((kind) => ({ kind, why: reason })),
    ),
    gaps: gapsIn(journal),
    runs: runsIn(journal),
  };
}

/** A review that did not reach its end shows nothing, whatever was confirmed in it. */
function whyNotShown(item: string, journal: readonly Entry[]): string {
  const { verdict } = verdictOn(item, journal);
  return verdict === "confirmed" ? "the review did not end" : verdict;
}

const leftOutBy = (
  step: string,
  journal: readonly Entry[],
): readonly LeftOut[] =>
  resultsOf(step, journal).flatMap(({ left = [] }) => left);

function gapsIn(journal: readonly Entry[]): Contents["gaps"] {
  const last = new Map<string, string | undefined>();
  const losses = new Map<string, number>();
  const sums = new Map<string, NotStarted["money"]>();
  for (const entry of journal) {
    if (entry.kind === "planned") {
      const branch = branchOf(entry.run);
      const lost = endOf(entry.run, journal)?.status === "lost";
      const before =
        entry.because === "another try" ? 0 : (losses.get(branch) ?? 0);
      losses.set(branch, lost ? before + 1 : 0);
      // In an earlier try the whole step may not have started.
      if (entry.run.item !== undefined) last.delete(entry.run.step);
      last.set(branchOf(entry.run), gapIn(endOf(entry.run, journal)));
    }
    // When an earlier run of this branch left a gap, the reason it was not closed is the newer one.
    if (entry.kind === "not started") {
      last.set(branchOf(entry), entry.why);
      sums.set(branchOf(entry), entry.money);
    }
  }
  return [...last].flatMap(([branch, why]) => {
    if (why === undefined) return [];
    const times = losses.get(branch) ?? 0;
    const money = sums.get(branch);
    const said =
      why === LOST && times > 1 ? `interrupted ${times} times in a row` : why;
    return [{ branch, why: said, ...(money === undefined ? {} : { money }) }];
  });
}

const LOST = "nobody knows how it ended";

function gapIn(outcome: Outcome | undefined): string | undefined {
  if (outcome === undefined) return "under way";
  switch (outcome.status) {
    case "ok":
      return missingIn(outcome.missing);
    case "partial":
    case "failed":
      return outcome.about === undefined
        ? outcome.cause
        : `${outcome.cause}: ${outcome.about}`;
    case "cancelled":
      return outcome.stop === "not confirmed"
        ? "nobody knows whether it still works"
        : "stopped";
    case "lost":
      return LOST;
  }
}

const missingIn = (missing: readonly string[] = []): string | undefined =>
  missing.length === 0 ? undefined : `missing: ${missing.join(", ")}`;

function runsIn(journal: readonly Entry[]): Contents["runs"] {
  const runs: Record<string, number> = {};
  for (const entry of journal) {
    if (entry.kind !== "planned" || entry.run.step !== "look") continue;
    const { item = "" } = entry.run;
    runs[item] = (runs[item] ?? 0) + 1;
  }
  return runs;
}
