import { next } from "./engine/engine.ts";
import { heldIn, stopIn, tryIn, underWay } from "./engine/reading.ts";
import { haltedBy } from "./engine/why-not.ts";
import type { Flow } from "./flow.ts";
import {
  nameOf,
  type Entry,
  type Outcome,
  type Run,
  type Stopped,
} from "./journal.ts";

/** What takes the place of agents, programs and the world outside while a task is played. */
export interface Played {
  /** How a run ends. It may look at everything that was there before. */
  readonly answer: (run: Run, journal: readonly Entry[]) => Outcome;
  /** What a run cost that ended without a price. Without it nobody can ever say. */
  readonly cost?: (run: Run) => number | undefined;
  /** Somebody stops the task as soon as it stands so. */
  readonly stop?: (journal: readonly Entry[]) => Stopped | undefined;
}

/**
 * Leads a task to its end by the same engine as a real one, and starts nothing. Runs end in the
 * order in which they were planned.
 */
export function play(
  flow: Flow,
  begun: readonly Entry[],
  { answer, cost, stop }: Played,
): readonly Entry[] {
  const journal = [...begun, ...next(flow, begun)];
  for (;;) {
    const now = stopIn(journal) === undefined ? stop?.(journal) : undefined;
    if (now !== undefined)
      journal.push(...next(flow, journal, { kind: "stop", stopped: now }));
    const [run] = underWay(journal);
    if (run === undefined) {
      // Nobody waits while it is played.
      const waits = tryIn(journal).waits !== undefined;
      const [held] = waits ? heldIn(journal) : [];
      const due = next(
        flow,
        journal,
        held
          ? { kind: "priced", run: held, microDollars: cost?.(held) }
          : { kind: "due" },
      );
      if (due.length === 0) return journal;
      journal.push(...due);
      continue;
    }
    const stopped = stopIn(journal);
    const halted = stopped ? haltedBy(stopped, flow, journal).map(nameOf) : [];
    const outcome = halted.includes(nameOf(run))
      ? ({ status: "cancelled", microDollars: undefined } as const)
      : answer(run, journal);
    journal.push(...next(flow, journal, { kind: "ended", run, outcome }));
  }
}
