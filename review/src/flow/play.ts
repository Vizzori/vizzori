import { next, underWay } from "./engine/engine.ts";
import type { Flow } from "./flow.ts";
import type { Entry, Outcome, Run, Stopped } from "./journal.ts";

/** What takes the place of agents, programs and the world outside while a task is played. */
export interface Played {
  /** How a run ends. It may look at everything that was there before. */
  readonly answer: (run: Run, journal: readonly Entry[]) => Outcome;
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
  { answer, stop }: Played,
): readonly Entry[] {
  const journal = [...begun, ...next(flow, begun)];
  let stopped: Stopped | undefined;
  for (;;) {
    if (stopped === undefined) {
      stopped = stop?.(journal);
      if (stopped !== undefined)
        journal.push(...next(flow, journal, { kind: "stop", stopped }));
    }
    const [run] = underWay(journal);
    if (run === undefined) return journal;
    const outcome = stopped
      ? ({ status: "cancelled", microDollars: undefined } as const)
      : answer(run, journal);
    journal.push(...next(flow, journal, { kind: "ended", run, outcome }));
  }
}
