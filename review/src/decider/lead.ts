import { setTimeout as wait } from "node:timers/promises";
import {
  next,
  stopIn,
  termsOf,
  underWay,
  type Happened,
} from "../flow/engine/engine.ts";
import type { Flow } from "../flow/flow.ts";
import {
  nameOf,
  type Entry,
  type Limit,
  type Outcome,
  type Run,
  type Stopped,
} from "../flow/journal.ts";
import type { Door, Order } from "./door.ts";

export interface Work {
  readonly flow: Flow;
  readonly door: Door;
  /** Keeps what was decided. Nothing is started before this is done. */
  readonly write: (entries: readonly Entry[]) => Promise<void>;
  /** Whether the journal takes this end of a run. */
  readonly fits: (value: unknown) => value is Outcome;
  /** Hears the name of a run at each sign of life from it. */
  readonly alive: (name: string) => void;
  /**
   * So long a run has to put away what it has, once it is told to stop. A question through the door
   * waits as long for its answer, and as long again before it is asked once more.
   */
  readonly graceMs: number;
}

export interface Led {
  /** The whole journal, once the task is over. */
  readonly ended: Promise<readonly Entry[]>;
  stop(stopped: Stopped): void;
}

/**
 * Leads one task to its end, from its first entry or from wherever its journal broke off. The engine
 * decides; here it is written down, and only then done.
 */
export function lead(work: Work, begun: readonly Entry[]): Led {
  const { flow, door, write, fits, alive, graceMs } = work;
  const { task } = termsOf(begun);
  const journal = [...begun];
  const halts = new Map<string, { step: string; halt: AbortController }>();
  const happened = queue<Happened>();

  const follow = (run: Run, limit: Limit, order?: Order): void => {
    const name = `${task}/${nameOf(run)}`;
    const halt = new AbortController();
    halts.set(name, { step: run.step, halt });
    const told = { name, order, limit, halt: halt.signal, alive, graceMs };
    void endOfRun(door, { ...told, fits }).then((outcome) => {
      halts.delete(name);
      happened.add({ kind: "ended", run, outcome });
    });
  };

  const writeDown = async (entries: readonly Entry[]): Promise<void> => {
    if (entries.length === 0) return;
    await write(entries);
    journal.push(...entries);
    for (const entry of entries) {
      if (entry.kind === "stopped") haltAll(entry.stopped);
      if (entry.kind !== "planned") continue;
      const { run, from, limit } = entry;
      follow(run, limit, { name: `${task}/${nameOf(run)}`, run, from, limit });
    }
  };

  /** A person who stops a review still gets its message, so what writes one goes on. */
  const haltAll = ({ by }: Stopped): void => {
    const kept =
      by === "a person" ? flow.steps.filter((one) => one.always) : [];
    for (const { step, halt } of halts.values())
      if (!kept.some(({ id }) => id === step)) halt.abort();
  };

  const toTheEnd = async (): Promise<readonly Entry[]> => {
    try {
      for (const run of underWay(journal)) follow(run, limitIn(journal, run));
      // The core before this one may have been killed between writing it down and doing it.
      const stopped = stopIn(journal);
      if (stopped) haltAll(stopped);
      await writeDown(next(flow, journal));
      while (!journal.some(({ kind }) => kind === "closed"))
        await writeDown(next(flow, journal, await happened.take()));
      return journal;
    } finally {
      // Only when something broke here is anything left. Nobody would hear its end.
      for (const { halt } of halts.values()) halt.abort();
    }
  };

  return {
    ended: toTheEnd(),
    stop: (stopped) => happened.add({ kind: "stop", stopped }),
  };
}

function limitIn(journal: readonly Entry[], run: Run): Limit {
  for (const entry of journal)
    if (entry.kind === "planned" && nameOf(entry.run) === nameOf(run))
      return entry.limit;
  throw new Error(`${nameOf(run)} was never planned`);
}

interface Followed {
  readonly name: string;
  /** Without it the run was started before, by a core that is gone. */
  readonly order: Order | undefined;
  readonly limit: Limit;
  readonly halt: AbortSignal;
  readonly fits: Work["fits"];
  readonly alive: (name: string) => void;
  readonly graceMs: number;
}

const BROKE = { status: "failed", cause: "broke" } as const;
const LATE = { status: "failed", cause: "limit", about: "time" } as const;

/**
 * Nobody confirmed that it was stopped, so it may still work and spend. This is the only end that no
 * rule can follow with a repeat: two must not do the same work.
 */
const OUT_OF_REACH: Outcome = { status: "cancelled", microDollars: undefined };

/**
 * Whatever happens, a run has an end. The clock is ours: one that hangs cannot be asked, and neither
 * can the way to it.
 */
async function endOfRun(
  door: Door,
  { name, order, limit, halt, fits, alive, graceMs }: Followed,
): Promise<Outcome> {
  const microDollars = undefined;
  const isStopped = async (): Promise<boolean> =>
    (await answerTo(() => door.stop(name), graceMs)).came;
  if (!order) {
    const state = await answerTo(() => door.state(name), graceMs);
    if (!state.came || state.value === "unknown")
      // Told all the same: it may be there after all.
      return (await isStopped())
        ? { status: "lost", microDollars }
        : OUT_OF_REACH;
  }
  const work = async (): Promise<void> => {
    if (order) await door.start(order);
    await door.listen(name, () => alive(name));
  };
  const over = work().then(
    () => "over" as const,
    // Whoever does the work broke, or only our way to it did. Then it still works.
    () => "broke" as const,
  );
  const time = AbortSignal.timeout(limit.timeMs);
  const first = await before(AbortSignal.any([halt, time]), over);
  const byItself = first.came && first.value === "over";
  const broke = first.came && first.value === "broke";
  const why = halt.aborted
    ? ({ status: "cancelled" } as const)
    : broke
      ? BROKE
      : LATE;
  if (!byItself) {
    if (!(await isStopped())) return OUT_OF_REACH;
    if (!(await before(AbortSignal.timeout(graceMs), over)).came)
      return { ...why, microDollars };
  }
  const result = await answerTo(() => door.result(name), graceMs);
  if (!result.came) {
    if (!byItself) return { ...why, microDollars };
    return (await isStopped()) ? { ...BROKE, microDollars } : OUT_OF_REACH;
  }
  const outcome = readable(result.value, fits);
  // Whoever does the work knows that it was stopped, and we know why.
  return outcome.status === "cancelled"
    ? { ...why, microDollars: outcome.microDollars }
    : outcome;
}

/**
 * One result that the journal does not take is the failure of one run, and not the end of the task.
 * Its price counts when that alone is good.
 */
function readable(value: unknown, fits: Work["fits"]): Outcome {
  if (fits(value)) return value;
  const fields = new Map<string, unknown>(
    typeof value === "object" && value !== null ? Object.entries(value) : [],
  );
  const price = { status: "lost", microDollars: fields.get("microDollars") };
  return {
    status: "failed",
    cause: "unreadable",
    microDollars: fits(price) ? price.microDollars : undefined,
  };
}

/** How often one question goes through the door before it counts as not answered. */
const TRIES = 3;

/** Every call may come again and then changes nothing, so one that failed is made again. */
async function answerTo<T>(
  question: () => Promise<T>,
  graceMs: number,
): Promise<Came<T>> {
  for (let tried = 1; ; tried++) {
    try {
      const answer = await before(AbortSignal.timeout(graceMs), question());
      if (answer.came) return answer;
    } catch {
      // The way there broke, and that may pass. After the last try it counts as no answer.
    }
    if (tried === TRIES) return { came: false };
    await wait(graceMs);
  }
}

type Came<T> =
  { readonly came: true; readonly value: T } | { readonly came: false };

/** What came of the work, when it was over before the signal. */
function before<T>(signal: AbortSignal, work: Promise<T>): Promise<Came<T>> {
  return new Promise((resolve, reject) => {
    const late = (): void => resolve({ came: false });
    if (signal.aborted) late();
    signal.addEventListener("abort", late, { once: true });
    work
      .then((value) => resolve({ came: true, value }), reject)
      .finally(() => signal.removeEventListener("abort", late));
  });
}

/** What happened while the core was writing waits here, in its order. */
function queue<T>(): { add(one: T): void; take(): Promise<T> } {
  const waiting: T[] = [];
  let wake = (): void => {};
  return {
    add: (one) => {
      waiting.push(one);
      wake();
    },
    take: async () => {
      for (;;) {
        const [one] = waiting.splice(0, 1);
        if (one !== undefined) return one;
        await new Promise<void>((resolve) => (wake = resolve));
      }
    },
  };
}
