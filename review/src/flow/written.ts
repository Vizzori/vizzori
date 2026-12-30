import { nameOf, type Entry, type Run } from "./journal.ts";

/** When and by whom an entry was written. */
export interface Stamp {
  /** In milliseconds, by the clock of whoever keeps the journal. */
  readonly at: number;
  /** While the same core led. Between two of them nobody knows how long nothing worked. */
  readonly shift: number;
}

/** An entry as it is read again. */
export interface Written extends Stamp {
  readonly entry: Entry;
}

/**
 * How long something of a task was at work, or only this run. A pause counts for nothing, and neither
 * does the time between two shifts: nobody led then.
 */
export function workedMs(
  journal: readonly Written[],
  now: Stamp,
  only?: Run,
): number {
  const works = new Set<string>();
  let worked = 0;
  for (const [at, { entry, ...stamp }] of journal.entries()) {
    if (entry.kind === "planned") works.add(nameOf(entry.run));
    if (entry.kind === "ended") works.delete(nameOf(entry.run));
    const until = journal[at + 1] ?? now;
    const counts =
      only === undefined ? works.size > 0 : works.has(nameOf(only));
    if (counts && until.shift === stamp.shift)
      worked += Math.max(0, until.at - stamp.at);
  }
  return worked;
}
