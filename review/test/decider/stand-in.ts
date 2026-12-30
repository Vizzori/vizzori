import type { Door, Order, State } from "../../src/decider/door.ts";
import type { Outcome } from "../../src/flow/journal.ts";

/** How a run behaves: it ends, or works until it is told to stop, or not even that. */
export type Behaviour =
  Outcome | "works on" | "does not listen" | "breaks" | "never starts";

export interface StandIn {
  readonly door: Door;
  /** Every call that changed something, in its order: `start T1/look.bugs/1`. */
  readonly calls: readonly string[];
}

/** Takes the place of whoever does the work. It knows only what it is told through the door. */
export function standIn(
  behaves: (order: Order) => Behaviour,
  /** What a run cost that had ended without a price. It throws as long as that is not known. */
  cost: (name: string) => number | undefined = () => undefined,
): StandIn {
  const calls: string[] = [];
  const runs = new Map<string, Kept>();
  const never = new Set<string>();
  const runOf = (name: string): Kept => {
    const run = runs.get(name);
    if (run === undefined) throw new Error(`nobody knows ${name}`);
    return run;
  };
  const door: Door = {
    start: async (order) => {
      const { name } = order;
      if (runs.has(name) || never.has(name)) return;
      const behaviour = behaves(order);
      calls.push(`start ${name}`);
      if (behaviour === "breaks") throw new Error("it broke");
      if (behaviour === "never starts") await new Promise(() => {});
      const run = keep(behaviour);
      runs.set(name, run);
      if (typeof behaviour !== "string") setImmediate(() => run.end(behaviour));
    },
    listen: async (name, alive) => {
      const { over } = runOf(name);
      alive();
      await over;
    },
    send: async (name, from) => {
      const { sent } = runOf(name);
      if (sent.has(from)) return;
      sent.add(from);
      calls.push(`send ${name}`);
    },
    stop: async (name) => {
      const run = runs.get(name);
      if (run?.outcome !== undefined || run?.told || never.has(name)) return;
      calls.push(`stop ${name}`);
      if (run === undefined) {
        never.add(name);
        return;
      }
      run.told = true;
      if (run.behaviour !== "does not listen")
        run.end({ status: "cancelled", microDollars: 7 });
    },
    state: async (name): Promise<State> => {
      const run = runs.get(name);
      if (run === undefined) return "unknown";
      return run.outcome === undefined ? "under way" : "ended";
    },
    cost: async (name) => ({
      // One that nobody knows never came so far that it could spend.
      microDollars: runs.has(name)
        ? (runs.get(name)?.outcome?.microDollars ?? cost(name))
        : 0,
    }),
    result: async (name) => {
      const { outcome } = runOf(name);
      if (outcome === undefined) throw new Error(`${name} has not ended`);
      return outcome;
    },
  };
  return { door, calls };
}

interface Kept {
  readonly behaviour: Behaviour;
  readonly over: Promise<void>;
  readonly end: (outcome: Outcome) => void;
  readonly sent: Set<string>;
  outcome: Outcome | undefined;
  told: boolean;
}

function keep(behaviour: Behaviour): Kept {
  const { promise, resolve } = Promise.withResolvers<void>();
  const kept: Kept = {
    behaviour,
    over: promise,
    end: (outcome) => {
      // The first end counts.
      kept.outcome ??= outcome;
      resolve();
    },
    sent: new Set(),
    outcome: undefined,
    told: false,
  };
  return kept;
}
