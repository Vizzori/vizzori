import { expect, test } from "vitest";
import type { Order } from "../../src/decider/door.ts";
import { lead, type Led } from "../../src/decider/lead.ts";
import {
  begunBy,
  CASES,
  PLAYED_TERMS,
  playCase,
  standInFor,
  type Case,
} from "../../src/decider/review/cases.ts";
import { contentsOf } from "../../src/decider/review/contents.ts";
import { REVIEW } from "../../src/decider/review/flow.ts";
import { underWay } from "../../src/flow/engine/engine.ts";
import {
  nameOf,
  type Entry,
  type Stopped,
  type Terms,
} from "../../src/flow/journal.ts";
import { checkDoor } from "./door-checks.ts";
import { standIn, type Behaviour, type StandIn } from "./stand-in.ts";

checkDoor("a stand-in", standIn);

interface Task extends StandIn {
  readonly led: Led;
  /** What was written, in its order, among the calls through the door. */
  readonly log: readonly string[];
  readonly alive: readonly string[];
}

/** A review whose agents behave as the case says, or as `unlike` says for one of them. */
function reviewOf(
  told: Case,
  {
    begun = begunBy(told, PLAYED_TERMS),
    unlike = () => undefined,
    onWrite = () => {},
    outlived = false,
  }: {
    begun?: readonly Entry[];
    /** Whoever works did not die with the core before this one. */
    outlived?: boolean;
    unlike?: (order: Order) => Behaviour | undefined;
    onWrite?: (journal: readonly Entry[]) => void;
  } = {},
): Task {
  const journal = [...begun];
  const log: string[] = [];
  const alive: string[] = [];
  const { answer, stop } = standInFor(told);
  const { door, calls } = standIn((order) => {
    log.push(`start ${nameOf(order.run)}`);
    return unlike(order) ?? answer(order.run, journal);
  });
  const running = outlived ? underWay(begun).map(nameOf) : [];
  for (const entry of begun)
    if (entry.kind === "planned" && running.includes(nameOf(entry.run)))
      void door.start({ ...entry, name: `played/${nameOf(entry.run)}` });
  const led = lead(
    {
      flow: REVIEW,
      door: {
        ...door,
        stop: (name) => {
          log.push(`stop ${name.replace("played/", "")}`);
          return door.stop(name);
        },
      },
      write: async (entries) => {
        onWrite([...journal, ...entries]);
        journal.push(...entries);
        for (const entry of entries)
          log.push(
            "run" in entry ? `${entry.kind} ${nameOf(entry.run)}` : entry.kind,
          );
        const stopped = stop?.(journal);
        if (stopped) led.stop(stopped);
      },
      alive: (name) => alive.push(name),
      graceMs: 20,
    },
    begun,
  );
  return { led, door, calls, log, alive };
}

const reasonsIn = (journal: readonly Entry[]): readonly string[] =>
  journal
    .flatMap((entry) =>
      entry.kind === "planned"
        ? [
            `${nameOf(entry.run)} from ${entry.from.toSorted().join(" ")} because ${entry.because}`,
          ]
        : [],
    )
    .toSorted();

const ANN: Stopped = { by: "a person", name: "Ann" };

test.each(Object.entries<Case>(CASES))(
  "CORE-TRY: what was played is what happens: %s",
  async (_, told) => {
    const played = playCase(told);
    const journal = await reviewOf(told).led.ended;
    expect(reasonsIn(journal)).toEqual(reasonsIn(played.journal));
    expect(contentsOf(journal)).toEqual(played.message);
  },
);

test("ARCH-CORE-JOURNAL: a run is written down before it is started", async () => {
  const { led, log, alive } = reviewOf(CASES["reviewer-silent"]);
  await led.ended;
  const started = log.filter((line) => line.startsWith("start "));
  expect(started).toHaveLength(8);
  for (const line of started) {
    const planned = log.indexOf(line.replace("start", "planned"));
    expect(planned).toBeGreaterThanOrEqual(0);
    expect(planned).toBeLessThan(log.indexOf(line));
  }
  expect(alive).toContain("played/look.bugs/1");
});

test("ARCH-CORE-JOURNAL: killed after every kind of entry, it ends with the same message", async () => {
  const told = CASES["reviewer-silent"];
  const whole = playCase(told).journal;
  const { shown, leftOut, gaps } = playCase(told).message;
  // Each time a core that knows nothing but the journal, and nobody behind the door any more.
  const ends = whole.slice(1, -1).map(async (_, at) => {
    const begun = whole.slice(0, at + 1);
    const finished = begun.flatMap((entry) =>
      entry.kind === "ended" ? [`start played/${nameOf(entry.run)}`] : [],
    );
    const { led, calls } = reviewOf(told, { begun });
    const journal = await led.ended;
    expect(contentsOf(journal)).toMatchObject({ shown, leftOut, gaps });
    expect(calls.filter((call) => finished.includes(call))).toEqual([]);
  });
  await Promise.all(ends);
});

/** Both reviewers were started, and one of them has finished. */
function halfway(): readonly Entry[] {
  const whole = playCase(CASES["all-well"]).journal;
  const at = whole.findIndex(
    (entry) => entry.kind === "ended" && nameOf(entry.run) === "look.bugs/1",
  );
  return whole.slice(0, at + 1);
}

test("ARCH-CORE-RESTART: only the reviewer that had not finished runs again", async () => {
  const task = reviewOf(CASES["all-well"], { begun: halfway() });
  const journal = await task.led.ended;
  const looked = task.calls.filter((call) => call.includes("look"));
  // Told to stop first: two must not do the same work.
  expect(looked).toEqual([
    "stop played/look.naming/1",
    "start played/look.naming/2",
  ]);
  expect(reasonsIn(journal)).toContain(
    "look.naming/2 from look.naming/1 because restart",
  );
});

test("ARCH-CORE-RESTART: a run that still works is listened to and not started again", async () => {
  const begun = halfway();
  const { door, calls } = standIn(({ run }) =>
    run.step === "look"
      ? { status: "ok", microDollars: 1 }
      : standInFor(CASES["all-well"]).answer(run, begun),
  );
  const entry = begun.find(
    (one) => one.kind === "planned" && nameOf(one.run) === "look.naming/1",
  );
  if (entry?.kind !== "planned") throw new Error("it was planned");
  await door.start({ ...entry, name: "played/look.naming/1" });
  const work = { flow: REVIEW, door, graceMs: 20, alive: () => {} };
  const journal = await lead({ ...work, write: async () => {} }, begun).ended;
  expect(calls.filter((call) => call.includes("look"))).toEqual([
    "start played/look.naming/1",
  ]);
  expect(contentsOf(journal).gaps).toEqual([]);
});

test("CORE-STOP: a person stops a review, and its message is still written", async () => {
  const task = reviewOf(CASES["all-well"], {
    unlike: ({ run }) => (run.step === "look" ? "works on" : undefined),
    onWrite: (journal) => {
      if (journal.some((one) => one.kind === "planned" && one.run.item))
        task.led.stop(ANN);
    },
  });
  const journal = await task.led.ended;
  const { log } = task;
  // The entry first: after a crash in between, the new core stops them as well.
  expect(log.indexOf("stopped")).toBeLessThan(log.indexOf("stop look.bugs/1"));
  expect(log).toContain("stop look.naming/1");
  expect(log.filter((line) => line.startsWith("start"))).toEqual([
    "start collect/1",
    "start look.bugs/1",
    "start look.naming/1",
    "start message/1",
  ]);
  expect(contentsOf(journal).end).toBe("stopped");
  expect(journal).toContainEqual({ kind: "stopped", stopped: ANN });
});

test.each<[string, Stopped, object]>([
  ["goes on when a person stops the review", ANN, { status: "ok" }],
  [
    "is stopped for a newer task",
    { by: "a newer task" },
    { status: "cancelled" },
  ],
])("CORE-STOP: a message that is being written %s", async (_, stopped, end) => {
  const task = reviewOf(CASES["all-well"], {
    onWrite: (journal) => {
      const last = journal.at(-1);
      if (last?.kind === "planned" && last.run.step === "message")
        task.led.stop(stopped);
    },
  });
  const journal = await task.led.ended;
  expect(journal).toContainEqual({
    kind: "ended",
    run: { step: "message", item: undefined, number: 1 },
    outcome: expect.objectContaining(end),
  });
});

test.each<[string, Stopped, string, readonly string[]]>([
  [
    "a person",
    ANN,
    "look.naming/1",
    ["stop look.bugs/1", "stop look.naming/1"],
  ],
  ["a newer task", { by: "a newer task" }, "message/1", ["stop message/1"]],
])(
  "CORE-STOP: killed right after it wrote the stop of %s, the next core carries it out",
  async (_, stopped, last, stops) => {
    const whole = playCase(CASES["all-well"]).journal;
    const at = whole.findIndex(
      (entry) => entry.kind === "planned" && nameOf(entry.run) === last,
    );
    const { led, log } = reviewOf(CASES["all-well"], {
      begun: [...whole.slice(0, at + 1), { kind: "stopped", stopped }],
      outlived: true,
      unlike: ({ run }) =>
        run.step === "look" || last === "message/1" ? "works on" : undefined,
    });
    await expect
      .poll(() => log.filter((line) => line.startsWith("stop ")))
      .toEqual(stops);
    expect(contentsOf(await led.ended).end).toBe("stopped");
  },
);

test("ARCH-CORE-DOOR: whoever does not listen to a stop is waited for only a short while", async () => {
  const task = reviewOf(CASES["all-well"], {
    unlike: ({ run }) => (run.item === "bugs" ? "does not listen" : undefined),
    onWrite: (journal) => {
      if (journal.some((one) => one.kind === "planned" && one.run.item))
        task.led.stop(ANN);
    },
  });
  const journal = await task.led.ended;
  expect(journal).toContainEqual({
    kind: "ended",
    run: { step: "look", item: "bugs", number: 1 },
    outcome: { status: "cancelled", microDollars: undefined },
  });
});

const quick: Terms = {
  ...PLAYED_TERMS,
  limits: {
    ...PLAYED_TERMS.limits,
    "look.naming": { microDollars: 500_000, timeMs: 20 },
  },
};

test.each([
  ["works on", 7],
  ["does not listen", undefined],
  ["never starts", undefined],
] as const)(
  "ARCH-CORE-MONEY: a run that %s is ended by the clock of the core",
  async (behaviour, microDollars) => {
    const told = CASES["all-well"];
    const task = reviewOf(told, {
      begun: begunBy(told, quick),
      unlike: ({ run }) => (run.item === "naming" ? behaviour : undefined),
    });
    const journal = await task.led.ended;
    expect(journal).toContainEqual({
      kind: "ended",
      run: { step: "look", item: "naming", number: 1 },
      outcome: {
        status: "failed",
        cause: "limit",
        about: "time",
        microDollars,
      },
    });
    expect(contentsOf(journal)).toMatchObject({
      end: "partial",
      shown: ["f1"],
      gaps: [{ branch: "look.naming", why: "limit: time" }],
    });
  },
);

test("CORE-TASK: when it cannot even be started, the others go on", async () => {
  const task = reviewOf(CASES["all-well"], {
    unlike: ({ run }) => (run.item === "naming" ? "breaks" : undefined),
  });
  expect(contentsOf(await task.led.ended)).toMatchObject({
    end: "partial",
    shown: ["f1"],
    gaps: [{ branch: "look.naming", why: "broke" }],
  });
});

test("ARCH-CORE-JOURNAL: what cannot be written down is not started, and the rest is stopped", async () => {
  const task = reviewOf(CASES["all-well"], {
    unlike: ({ run }) => (run.item === "naming" ? "works on" : undefined),
    onWrite: (journal) => {
      if (journal.some((one) => one.kind === "ended" && one.run.item))
        throw new Error("the disk is full");
    },
  });
  await expect(task.led.ended).rejects.toThrow("the disk is full");
  expect(task.calls.filter((call) => call.includes("sort"))).toEqual([]);
  expect(task.calls).toContain("stop played/look.naming/1");
});
