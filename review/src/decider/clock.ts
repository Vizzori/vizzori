import type { Entry, Run } from "../flow/journal.ts";
import {
  workedMs,
  type Span,
  type Stamp,
  type Timed,
  type Written,
} from "../flow/written.ts";

/** A task as it was read: what is in its journal, and what time it was then by the same clock. */
export interface Begun {
  readonly entries: readonly Written[];
  /** When a core led since the first of them, one after another, until it was read. */
  readonly led: readonly Span[];
  readonly now: Stamp;
}

/**
 * When everything happened. It goes on from the time of the journal and not from that of this computer,
 * so a wait that began before a restart goes on and does not begin anew.
 */
export interface Clock {
  /** Entries that were just written. */
  note(entries: readonly Entry[]): void;
  /** How long ago the last of these entries was written, also while the service did not run. */
  since(is: (entry: Entry) => boolean): number;
  /** How long the task was at work, or one run of it. */
  workedMs(run?: Run): number;
}

export function clockFrom({ entries, led, now }: Begun): Clock {
  const times: Timed[] = [...entries];
  const read = performance.now();
  const at = (): number => now.at + performance.now() - read;
  return {
    note: (more) => {
      const stamp = { at: at(), core: now.core };
      times.push(...more.map((entry) => ({ entry, ...stamp })));
    },
    since: (is) => {
      const last = times.findLast(({ entry }) => is(entry));
      return last === undefined ? 0 : at() - last.at;
    },
    workedMs: (run) =>
      workedMs(times, [...led, { from: now.at, to: at() }], run),
  };
}

const LONGEST_MS = 2 ** 31 - 1;

/** What a timer of Node.js takes: whole milliseconds, not below zero, and at most 24 days. */
export const waitable = (ms: number): number =>
  Math.min(Math.max(Math.ceil(ms), 0), LONGEST_MS);

/** Rings once, and only for the time it was set to last. */
export interface Alarm {
  set(ms: number | undefined): void;
}

export function alarm(ring: () => void): Alarm {
  let timer: NodeJS.Timeout | undefined;
  const set = (ms: number | undefined): void => {
    clearTimeout(timer);
    if (ms === undefined) return;
    timer = setTimeout(
      () => (ms > LONGEST_MS ? set(ms - LONGEST_MS) : ring()),
      waitable(ms),
    );
    // Not a reason to keep the process alive.
    timer.unref();
  };
  return { set };
}
