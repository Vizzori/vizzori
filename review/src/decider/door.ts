import type { Limit, Run } from "../flow/journal.ts";

/** What a run is started with. */
export interface Order {
  /**
   * Of this run alone, in all tasks, also after the journal was restored from a backup:
   * `T42/look.bugs/1/5f0c2a917be4`.
   */
  readonly name: string;
  readonly run: Run;
  /** The runs whose results it works with, by their names in the task. */
  readonly from: readonly string[];
  readonly limit: Limit;
}

/** `unknown` when whoever did it is gone and left no end. It never means that it still works. */
export type State = "under way" | "ended" | "unknown";

/**
 * All that the core knows of whoever does the work: our own processes, a machine, a person, and what
 * writes the message. Every call may come again with the same name, and then changes nothing.
 */
export interface Door {
  start(order: Order): Promise<void>;
  /** Ends with the run. Until then `alive` is called at each sign of life. */
  listen(name: string, alive: () => void): Promise<void>;
  /** Hands on what a judge had to say. `from` is the run that judged. */
  send(name: string, from: string): Promise<void>;
  /**
   * The run ends soon after, with what it has. One that has ended stays as it is, and one that has
   * not begun never begins: the order to start it may still be on its way.
   */
  stop(name: string): Promise<void>;
  state(name: string): Promise<State>;
  /**
   * What a run cost that ended without a price, as `{ microDollars }`: zero when it never came so far
   * that it could spend, and undefined when nobody can ever say. As long as it is only not known yet,
   * this fails. It comes from outside, too.
   */
  cost(name: string): Promise<unknown>;
  /** How it ended, once it has. It comes from outside, so it counts only after a check. */
  result(name: string): Promise<unknown>;
}
