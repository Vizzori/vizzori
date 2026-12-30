import { setTimeout as wait } from "node:timers/promises";
import {
  haltedBy,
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
  /** Is aborted, with the reason, once another core leads. Then every run belongs to that one. */
  readonly leads: AbortSignal;
  /** Hears the name of a run at each sign of life from it. */
  readonly alive: (name: string) => void;
  /** So long a run has to put away what it has, once it is told to stop. */
  readonly graceMs: number;
  /** So long a question through the door waits for its answer, and again before it is repeated. */
  readonly answerMs: number;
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
export function lead(all: Work, begun: readonly Entry[]): Led {
  const { flow, write, leads } = all;
  const work = { ...all, door: whileLeading(all) };
  const { task } = termsOf(begun);
  const journal = [...begun];
  const halts = new Map<string, AbortController>();
  const happened = queue<Happened>();

  const follow = (run: Run, limit: Limit, order?: Order): void => {
    const name = `${task}/${nameOf(run)}`;
    const halt = new AbortController();
    halts.set(name, halt);
    const told = { name, order, limit, halt: halt.signal };
    void endOfRun(work, told).then((outcome) => {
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

  const haltAll = (stopped: Stopped): void => {
    for (const run of haltedBy(stopped, flow, journal))
      halts.get(`${task}/${nameOf(run)}`)?.abort();
  };

  const toTheEnd = async (): Promise<readonly Entry[]> => {
    try {
      for (const run of underWay(journal)) follow(run, limitIn(journal, run));
      // The core before this one may have been killed between writing it down and doing it.
      const stopped = stopIn(journal);
      if (stopped) haltAll(stopped);
      await writeDown(next(flow, journal));
      while (!journal.some(({ kind }) => kind === "closed")) {
        const heard = await before(leads, happened.take());
        leads.throwIfAborted();
        if (heard.came) await writeDown(next(flow, journal, heard.value));
      }
      return journal;
    } finally {
      // Only when something broke here is anything left. Nobody would hear its end. But what another
      // core leads now is heard by that one.
      if (!leads.aborted) for (const halt of halts.values()) halt.abort();
    }
  };

  return {
    ended: toTheEnd(),
    stop: (stopped) => happened.add({ kind: "stop", stopped }),
  };
}

/**
 * The door as long as this core leads. After that nothing is started, stopped or handed on any more:
 * the names of the runs are the same for the core that took over, and it listens to them.
 */
function whileLeading({ door, leads }: Work): Door {
  return {
    ...door,
    start: async (order) => {
      leads.throwIfAborted();
      await door.start(order);
    },
    send: async (name, from) => {
      leads.throwIfAborted();
      await door.send(name, from);
    },
    stop: async (name) => {
      leads.throwIfAborted();
      await door.stop(name);
    },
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
}

const BROKE = { status: "failed", cause: "broke" } as const;
const LOST = { status: "lost" } as const;
const LATE = { status: "failed", cause: "limit", about: "time" } as const;

/**
 * Nobody confirmed that it was stopped, so it may still work and spend. This is the only end that no
 * rule can follow with a repeat: two must not do the same work.
 */
const OUT_OF_REACH: Outcome = {
  status: "cancelled",
  stop: "not confirmed",
  microDollars: undefined,
};

/**
 * Whatever happens, a run has an end. The clock is ours: one that hangs cannot be asked, and neither
 * can the way to it.
 */
async function endOfRun(
  { door, fits, alive, graceMs, answerMs }: Work,
  { name, order, limit, halt }: Followed,
): Promise<Outcome> {
  const microDollars = undefined;
  const isStopped = async (): Promise<boolean> =>
    (await answerTo(() => door.stop(name), answerMs)).came;
  if (!order) {
    const state = await answerTo(() => door.state(name), answerMs, halt);
    // Once it is to be stopped, it does not matter any more whether it works.
    if (state.came ? state.value === "unknown" : !halt.aborted)
      // Told all the same: it may be there after all.
      return (await isStopped())
        ? { status: "lost", microDollars }
        : OUT_OF_REACH;
  }
  const ends = AbortSignal.any([halt, AbortSignal.timeout(limit.timeMs)]);
  /** One broken connection says nothing about the work, so whoever does it is asked. */
  const toItsEnd = async (): Promise<"over" | "broke"> => {
    let begins = order;
    // Since the last sign of life. One that gives them goes on until its time is up.
    for (let broken = 0; ;) {
      try {
        const begun = begins;
        begins = undefined;
        if (begun) await door.start(begun);
        await door.listen(name, () => {
          broken = 0;
          alive(name);
        });
        return "over";
      } catch {
        // Whoever does the work broke, or only our way to it did.
        broken += 1;
      }
      if (broken === TRIES) return "broke";
      const state = await answerTo(() => door.state(name), answerMs, ends);
      if (!state.came || state.value === "unknown") return "broke";
      if (state.value === "ended") return "over";
      await pause(answerMs, ends);
    }
  };
  const over = toItsEnd();
  const first = await before(ends, over);
  const byItself = first.came && first.value === "over";
  const why = halt.aborted
    ? ({ status: "cancelled" } as const)
    : first.came
      ? BROKE
      : LATE;
  if (!byItself) {
    if (!(await isStopped())) return OUT_OF_REACH;
    if (!(await before(AbortSignal.timeout(graceMs), over)).came)
      return { ...why, microDollars };
  }
  const result = await answerTo(() => door.result(name), answerMs);
  if (!result.came)
    return byItself && !(await isStopped())
      ? OUT_OF_REACH
      : { ...why, microDollars };
  const outcome = readable(result.value, fits);
  if (outcome.status !== "cancelled") return outcome;
  // Whoever does the work knows that it was stopped, and we know why. When it was not us, it was
  // interrupted, for example because its machine was shut down.
  const ended = byItself && why === BROKE ? LOST : why;
  return { ...ended, microDollars: outcome.microDollars };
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

/**
 * Every call may come again and then changes nothing, so one that failed is made again. Nobody waits
 * for the answer any more once `halt` says so.
 */
async function answerTo<T>(
  question: () => Promise<T>,
  answerMs: number,
  halt: AbortSignal = new AbortController().signal,
): Promise<Came<T>> {
  const soon = () => AbortSignal.any([halt, AbortSignal.timeout(answerMs)]);
  for (let tried = 1; ; tried++) {
    try {
      const answer = await before(soon(), question());
      if (answer.came) return answer;
    } catch {
      // The way there broke, and that may pass. After the last try it counts as no answer.
    }
    if (tried === TRIES || halt.aborted) return { came: false };
    await pause(answerMs, halt);
  }
}

/** Not a reason to keep the process alive. Every other wait here is none either. */
const pause = (ms: number, halt: AbortSignal): Promise<Came<void>> =>
  before(halt, wait(ms, undefined, { ref: false }));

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
