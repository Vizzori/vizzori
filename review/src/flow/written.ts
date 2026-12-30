import { nameOf, type Entry, type Run } from "./journal.ts";

/** When and by whom an entry was written. */
export interface Stamp {
  /** In milliseconds since 1970, by the clock of the database. */
  readonly at: number;
  /** Which core led then. One that was started again is another one. */
  readonly core: string;
}

/** An entry as it is read again. */
export interface Timed extends Stamp {
  readonly entry: Entry;
}

/** An entry as it is kept. */
export interface Written extends Timed {
  /** Was given by chance when it was written. The name outside of a run planned here ends with it. */
  readonly tag: string;
}

/**
 * How long something of a task was at work, or only this run. A pause counts for nothing, and neither
 * does the time between two cores: nobody led then.
 */
export function workedMs(
  journal: readonly Timed[],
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
    if (counts && until.core === stamp.core)
      worked += Math.max(0, until.at - stamp.at);
  }
  return worked;
}
