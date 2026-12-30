import type { Entry } from "./journal.ts";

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
