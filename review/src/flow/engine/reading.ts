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

/** All that the runs of a step hand on, in the order in which they ended. */
export function handedBy(
  step: string,
  journal: readonly Entry[],
): readonly Handed[] {
  return journal.flatMap((entry) =>
    entry.kind === "ended" &&
    entry.run.step === step &&
    (entry.outcome.status === "ok" || entry.outcome.status === "partial")
      ? (entry.outcome.handed ?? [])
      : [],
  );
}

/** What a run grows out of: the one before it, or the last step that did anything. */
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
    const useful = runs.filter((run) => {
      const status = endOf(run, journal)?.status;
      return status === "ok" || status === "partial";
    });
    // Where nothing came of a step, the last run of each branch says why.
    const last = new Map(runs.map((run) => [branchOf(run), run])).values();
    if (runs.length > 0)
      return (useful.length > 0 ? useful : [...last]).map((run) => nameOf(run));
  }
  return [];
}
