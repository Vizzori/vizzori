import { next, type Happened } from "../flow/engine/engine.ts";
import {
  isLate,
  stopIn,
  termsOf,
  tryIn,
  underWay,
  unpricedIn,
} from "../flow/engine/reading.ts";
import { haltedBy, lateIn } from "../flow/engine/why-not.ts";
import type { Flow } from "../flow/flow.ts";
import {
  nameOf,
  type Entry,
  type Limit,
  type Outcome,
  type Run,
  type Stopped,
} from "../flow/journal.ts";
import { alarm, clockFrom, type Begun } from "./clock.ts";
import type { Door, Order } from "./door.ts";
import {
  answersLate,
  before,
  costLater,
  endOfRun,
  LATE_TASK,
  STOPPED,
  type Halted,
} from "./run.ts";

export interface Work {
  /** All that this release can lead: more than one version of a flow while tasks of an older one go on. */
  readonly flows: readonly Flow[];
  readonly door: Door;
  /** Keeps what was decided, and gives the tag it is kept with. Nothing is started before this is done. */
  readonly write: (entries: readonly Entry[]) => Promise<string>;
  /** Whether the journal takes this end of a run. */
  readonly fits: (value: unknown) => value is Outcome;
  /** Is aborted, with the reason, once another core leads, or this one ends. Then no run is of this one. */
  readonly leads: AbortSignal;
  /** Hears the name of a run at each sign of life from it. */
  readonly alive: (name: string) => void;
  /** So long a run has to put away what it has, once it is told to stop. */
  readonly graceMs: number;
  /** So long a question through the door waits for its answer, and again before it is repeated. */
  readonly answerMs: number;
}

export interface Led {
  /** The journal, once the task is over. */
  readonly ended: Promise<readonly Entry[]>;
  /**
   * And once nobody has to be asked any more what its runs cost, a day later at most. Until then the task
   * goes on being led here. Whoever waits only for the end need not listen to it.
   */
  readonly priced: Promise<readonly Entry[]>;
  stop(stopped: Stopped): void;
}

/**
 * Leads one task to its end, from its first entry or from wherever its journal broke off, and one that is
 * over until it is known what it cost. The engine
 * decides; here it is written down, and only then done.
 */
export function lead(all: Work, begun: Begun): Led {
  const { write, leads } = all;
  const work = { ...all, door: whileLeading(all) };
  const journal = begun.entries.map(({ entry }) => entry);
  const { task, flow: began, timeMs, askCostMs } = termsOf(journal);
  const carried = all.flows.find(
    ({ name, version }) => name === began.name && version === began.version,
  );
  // By the steps of another version it would do what nobody laid down for it. So it only ends.
  const flow = carried ?? { ...began, steps: [] };
  const clock = clockFrom(begun);
  /** By the name of a run in the task: its name outside. */
  const names = new Map<string, string>();
  const nameAll = (entries: readonly Entry[], tag: string): void => {
    for (const entry of entries)
      if (entry.kind === "planned")
        names.set(nameOf(entry.run), `${task}/${nameOf(entry.run)}/${tag}`);
  };
  for (const { entry, tag } of begun.entries) nameAll([entry], tag);
  const nameOutside = (run: Run): string => {
    const name = names.get(nameOf(run));
    if (name === undefined) throw new Error(`${nameOf(run)} was never planned`);
    return name;
  };
  const halts = new Map<string, (as: Halted) => void>();
  const happened = queue<Happened>();
  const over = new AbortController();
  const allPriced = new AbortController();
  const nextTry = alarm(() => happened.add({ kind: "due" }));
  const timeEnds = alarm(() => happened.add({ kind: "out of time" }));
  const setAlarms = (): void => {
    const { waits } = tryIn(journal);
    const works = underWay(journal).length > 0 && !isLate(journal);
    timeEnds.set(works ? timeMs - clock.workedMs() : undefined);
    nextTry.set(
      waits && !stopIn(journal)
        ? waits.pauseMs - clock.since(({ kind }) => kind === "waits")
        : undefined,
    );
    askCosts();
  };

  const asked = new Set<string>();
  /** Beside all else: a repeat that still fits does not wait for it. */
  const askCosts = (): void => {
    for (const run of unpricedIn(journal)) {
      const name = nameOutside(run);
      if (asked.has(name)) continue;
      asked.add(name);
      const ended = clock.since(
        (entry) => entry.kind === "ended" && nameOf(entry.run) === nameOf(run),
      );
      const wait = { forMs: askCostMs - ended, over: allPriced.signal };
      void costLater(work, name, wait).then((cost) => {
        if (cost) happened.add({ kind: "priced", run, ...cost });
      });
    }
  };

  const follow = (run: Run, limit: Limit, order?: Order): void => {
    const name = nameOutside(run);
    const halt = new AbortController();
    let as: Halted = STOPPED;
    halts.set(name, (why) => {
      if (!halt.signal.aborted) as = why;
      halt.abort();
    });
    const told = {
      name,
      order,
      // The time it had with the cores before this one is gone.
      timeMs: order ? limit.timeMs : limit.timeMs - clock.workedMs(run),
      halt: halt.signal,
      haltedAs: () => as,
    };
    void endOfRun(work, told).then(async ({ outcome, answered }) => {
      halts.delete(name);
      happened.add({ kind: "ended", run, outcome });
      if (!answered && (await answersLate(work, name, over.signal)))
        happened.add({ kind: "late", run });
    });
  };

  const writeDown = async (entries: readonly Entry[]): Promise<void> => {
    if (entries.length === 0) return;
    nameAll(entries, await write(entries));
    journal.push(...entries);
    clock.note(entries);
    setAlarms();
    for (const entry of entries) {
      if (entry.kind === "stopped" || entry.kind === "out of time") haltThose();
      if (entry.kind !== "planned") continue;
      const { run, from, limit } = entry;
      follow(run, limit, { name: nameOutside(run), run, from, limit });
    }
  };

  /**
   * The alarm rings only while something works, so after a restart between two steps it never rang. The
   * time is looked at once more before an agent starts.
   */
  const goOn = async (heard?: Happened): Promise<void> => {
    const more = next(flow, journal, heard);
    const usedUp = !isLate(journal) && clock.workedMs() >= timeMs;
    if (!usedUp || !startsAgent(flow, more)) return writeDown(more);
    await writeDown(next(flow, journal, { kind: "out of time" }));
    await writeDown(next(flow, journal, heard));
  };

  /** By what the journal says. */
  const haltThose = (): void => {
    const stopped = stopIn(journal);
    const halt = (runs: readonly Run[], as: Halted): void => {
      for (const run of runs) halts.get(nameOutside(run))?.(as);
    };
    if (stopped) halt(haltedBy(stopped, flow, journal), STOPPED);
    if (isLate(journal)) halt(lateIn(flow, journal), LATE_TASK);
  };

  /** What happens until then, one after another. */
  const hearUntil = async (done: () => boolean): Promise<void> => {
    while (!done()) {
      const heard = await before(leads, happened.take());
      leads.throwIfAborted();
      if (heard.came) await goOn(heard.value);
    }
  };

  const toTheEnd = async (): Promise<readonly Entry[]> => {
    try {
      for (const run of underWay(journal)) follow(run, limitIn(journal, run));
      // The core before this one may have been killed between writing it down and doing it.
      haltThose();
      setAlarms();
      await goOn(
        carried ? undefined : { kind: "stop", stopped: { by: "an update" } },
      );
      await hearUntil(() => journal.some(({ kind }) => kind === "closed"));
      // More may be written into it, and whoever waits for the end gets it as it was then.
      return [...journal];
    } finally {
      over.abort();
      nextTry.set(undefined);
      timeEnds.set(undefined);
      // Only when something broke here is anything left. Nobody would hear its end. But what another
      // core leads now is heard by that one.
      if (!leads.aborted) for (const halt of halts.values()) halt(STOPPED);
    }
  };

  const ended = toTheEnd();
  const priced = ended
    .then(async () => {
      await hearUntil(() => unpricedIn(journal).length === 0);
      return journal;
    })
    .finally(() => allPriced.abort());
  // When it broke before the end, `ended` says so. After it, the next core asks again.
  priced.catch(() => {});
  return {
    ended,
    priced,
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

const startsAgent = ({ steps }: Flow, entries: readonly Entry[]): boolean =>
  entries.some(
    (entry) =>
      entry.kind === "planned" &&
      steps.some(({ id, by }) => id === entry.run.step && by === "agent"),
  );

function limitIn(journal: readonly Entry[], run: Run): Limit {
  for (const entry of journal)
    if (entry.kind === "planned" && nameOf(entry.run) === nameOf(run))
      return entry.limit;
  throw new Error(`${nameOf(run)} was never planned`);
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
