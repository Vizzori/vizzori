import type { Entry } from "../flow/journal.ts";
import type { Stamp, Written } from "../flow/written.ts";

/** A task as it was read: what is in its journal, and what time it was then by the same clock. */
export interface Begun {
  readonly entries: readonly Written[];
  readonly now: Stamp;
}

/**
 * When everything happened. It goes on from the time of the journal and not from that of this computer,
 * so a wait that began before a restart goes on and does not begin anew.
 */
export interface Clock {
  /** Entries that were just written. */
  note(entries: readonly Entry[]): void;
  /** How long ago the last entry of this kind was written, also while the service did not run. */
  since(kind: Entry["kind"]): number;
}

export function clockFrom({ entries, now }: Begun): Clock {
  const times: Written[] = [...entries];
  const read = performance.now();
  const at = (): number => now.at + performance.now() - read;
  return {
    note: (more) => {
      const stamp = { at: at(), shift: now.shift };
      times.push(...more.map((entry) => ({ entry, ...stamp })));
    },
    since: (kind) => {
      const last = times.findLast(({ entry }) => entry.kind === kind);
      return last === undefined ? 0 : at() - last.at;
    },
  };
}

/** The longest that a timer of Node.js can wait. */
const LONGEST_MS = 2 ** 31 - 1;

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
      Math.min(Math.max(ms, 0), LONGEST_MS),
    );
    // Not a reason to keep the process alive.
    timer.unref();
  };
  return { set };
}
