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

/** A time in which one core led: from its beginning to the last sign of life of it. */
export interface Span {
  readonly from: number;
  readonly to: number;
}

/**
 * How long something of a task was at work, or only this run. A pause counts for nothing, and neither
 * does the time between two cores: nobody led then. The last one leads until now.
 */
export function workedMs(
  journal: readonly Timed[],
  led: readonly Span[],
  only?: Run,
): number {
  const works = new Set<string>();
  let worked = 0;
  for (const [place, { entry, at }] of journal.entries()) {
    if (entry.kind === "planned") works.add(nameOf(entry.run));
    if (entry.kind === "ended") works.delete(nameOf(entry.run));
    const until = journal[place + 1]?.at ?? Number.POSITIVE_INFINITY;
    const counts =
      only === undefined ? works.size > 0 : works.has(nameOf(only));
    if (!counts) continue;
    for (const { from, to } of led)
      worked += Math.max(0, Math.min(until, to) - Math.max(at, from));
  }
  return worked;
}
