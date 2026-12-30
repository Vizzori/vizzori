import type { Step } from "../flow.ts";
import {
  branchOf,
  nameOf,
  type Entry,
  type Handed,
  type Outcome,
  type Run,
  type Stopped,
  type Terms,
} from "../journal.ts";

/** What the journal of a task says. */

export function termsOf(journal: readonly Entry[]): Terms {
  const [first] = journal;
  if (first?.kind !== "begun")
    throw new Error("a journal begins with the terms of its task");
  return first.terms;
}

/** Who stopped the task, if anybody did. */
export function stopIn(journal: readonly Entry[]): Stopped | undefined {
  for (const entry of journal)
    if (entry.kind === "stopped") return entry.stopped;
  return undefined;
}

export const isLate = (journal: readonly Entry[]): boolean =>
  journal.some(({ kind }) => kind === "out of time");

/** The runs that were planned and have no end yet. */
export function underWay(journal: readonly Entry[]): readonly Run[] {
  return journal.flatMap((entry) =>
    entry.kind === "planned" && endOf(entry.run, journal) === undefined
      ? [entry.run]
      : [],
  );
}

/** What a run came to. Undefined while it is under way. */
export function endOf(
  run: Run,
  journal: readonly Entry[],
): Outcome | undefined {
  const name = nameOf(run);
  for (const entry of journal)
    if (entry.kind === "ended" && nameOf(entry.run) === name)
      return entry.outcome;
  return undefined;
}

/**
 * Whether a run failed for a reason that can pass. All else stays the same however often it is tried.
 */
export const canPass = (outcome: Outcome | undefined): boolean =>
  outcome?.status === "lost" ||
  (outcome?.status === "failed" &&
    (outcome.cause === "broke" || outcome.cause === "pause"));

const pricedIn = (run: Run, journal: readonly Entry[]) =>
  journal.find(
    (entry): entry is Extract<Entry, { kind: "priced" }> =>
      entry.kind === "priced" && nameOf(entry.run) === nameOf(run),
  );

/** What a run cost, whenever that was learned. */
export const costOf = (
  run: Run,
  journal: readonly Entry[],
): number | undefined =>
  endOf(run, journal)?.microDollars ?? pricedIn(run, journal)?.microDollars;

/** Whether this run ended without a price, and nobody was heard about it since. */
export function hasNoPrice(run: Run, journal: readonly Entry[]): boolean {
  const end = endOf(run, journal);
  return (
    end !== undefined &&
    end.microDollars === undefined &&
    pricedIn(run, journal) === undefined
  );
}

/**
 * The runs that ended without a price, for whatever reason, and nobody has said it since. Until somebody
 * does, each counts with its whole limit.
 */
export const unpricedIn = (journal: readonly Entry[]): readonly Run[] =>
  journal.flatMap((entry) =>
    entry.kind === "ended" && hasNoPrice(entry.run, journal) ? [entry.run] : [],
  );

/** Those of them that failed because somebody did not answer. The next try waits for what they cost. */
export const heldIn = (journal: readonly Entry[]): readonly Run[] =>
  unpricedIn(journal).filter((run) => canPass(endOf(run, journal)));

/** Which try of the task this is. */
export interface Try {
  readonly number: number;
  /** Its place in the journal. What is behind it belongs to this try. */
  readonly since: number;
  /** Once it is known that another one follows. */
  readonly waits: Extract<Entry, { kind: "waits" }> | undefined;
}

export function tryIn(journal: readonly Entry[]): Try {
  let now: Try = { number: 1, since: 0, waits: undefined };
  for (const [since, entry] of journal.entries()) {
    if (entry.kind === "waits") now = { ...now, waits: entry };
    if (entry.kind === "another try")
      now = { number: entry.number, since, waits: undefined };
  }
  return now;
}

export type Came = Extract<Outcome, { status: "ok" | "partial" }>;

export const cameOf = (
  run: Run,
  journal: readonly Entry[],
): Came | undefined => {
  const end = endOf(run, journal);
  return end?.status === "ok" || end?.status === "partial" ? end : undefined;
};

/**
 * The runs of a step whose results count, by name. When a program ran again in another try, it did so
 * with all there was by then, so what it said before counts no more.
 */
function countingIn(
  step: string,
  journal: readonly Entry[],
): ReadonlySet<string> {
  /** By branch: its runs, those of each try together. */
  const tries = new Map<string, Run[][]>();
  for (const entry of journal) {
    if (entry.kind !== "planned" || entry.run.step !== step) continue;
    const { run, because } = entry;
    const all = tries.get(branchOf(run)) ?? [[]];
    if (because === "another try") all.push([]);
    all.at(-1)?.push(run);
    tries.set(branchOf(run), all);
  }
  return new Set(
    [...tries.values()].flatMap((all) =>
      (all.findLast((runs) => runs.some((run) => cameOf(run, journal))) ?? [])
        .filter((run) => cameOf(run, journal) !== undefined)
        .map((run) => nameOf(run)),
    ),
  );
}

/** What came of a step, in the order in which its runs ended. */
export function resultsOf(
  step: string,
  journal: readonly Entry[],
): readonly Came[] {
  const counts = countingIn(step, journal);
  return journal.flatMap((entry) => {
    if (entry.kind !== "ended" || !counts.has(nameOf(entry.run))) return [];
    const came = cameOf(entry.run, journal);
    return came === undefined ? [] : [came];
  });
}

/** All that the runs of a step hand on. */
export function handedBy(
  step: string,
  journal: readonly Entry[],
): readonly Handed[] {
  return resultsOf(step, journal).flatMap(({ handed = [] }) => handed);
}

/**
 * What a run grows out of: the one before it, whose work it does once more, or what counts of the last
 * step that did anything.
 */
export function originOf(
  after: Run | undefined,
  before: readonly Step[],
  journal: readonly Entry[],
): readonly string[] {
  if (after) return [nameOf(after)];
  for (const { id } of before.toReversed()) {
    const runs = journal.flatMap((entry) =>
      entry.kind === "planned" && entry.run.step === id ? [entry.run] : [],
    );
    const counts = countingIn(id, journal);
    const useful = runs.filter((run) => counts.has(nameOf(run)));
    // Where nothing came of a step, the last run of each branch says why.
    const last = new Map(runs.map((run) => [branchOf(run), run])).values();
    if (runs.length > 0)
      return (useful.length > 0 ? useful : [...last]).map((run) => nameOf(run));
  }
  return [];
}
