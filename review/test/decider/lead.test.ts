import { expect, test } from "vitest";
import type { Begun } from "../../src/decider/clock.ts";
import type { Door, Order } from "../../src/decider/door.ts";
import { lead, type Led } from "../../src/decider/lead.ts";
import {
  begunBy,
  CASES,
  PLAYED_PERSON,
  PLAYED_TERMS,
  playCase,
  standInFor,
  type Case,
} from "../../src/decider/review/cases.ts";
import { contentsOf } from "../../src/decider/review/contents.ts";
import { termsFor } from "../../src/decider/review/terms.ts";
import { countedIn } from "../../src/flow/engine/money.ts";
import { REVIEW } from "../../src/decider/review/flow.ts";
import { underWay } from "../../src/flow/engine/reading.ts";
import type { Flow } from "../../src/flow/flow.ts";
import {
  nameOf,
  type Entry,
  type Outcome,
  type Stopped,
  type Terms,
} from "../../src/flow/journal.ts";
import { drawGraph } from "../../src/flow/show/graph.ts";
import { ENTRY, OUTCOME } from "../../src/journal/entries.ts";
import { checkDoor } from "./door-checks.ts";
import { standIn, type Behaviour, type StandIn } from "./stand-in.ts";

checkDoor("a stand-in", standIn);

/** Nobody waits for minutes here. */
const TERMS: Terms = { ...PLAYED_TERMS, pausesMs: [1, 1] };

const asRead = (
  entries: readonly Entry[],
  ago: (entry: Entry) => number = () => 0,
  /** So long ago the core before this one was seen for the last time. Without it, it was this one. */
  died = 0,
): Begun => ({
  entries: entries.map((entry) => ({
    entry,
    at: 1e12 - ago(entry),
    core: died > 0 ? "first" : "second",
    tag: "tag",
  })),
  led: [{ from: 1e12 - Math.max(...entries.map(ago)), to: 1e12 - died }],
  now: { at: 1e12, core: "second" },
});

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
    begun = begunBy(told, TERMS),
    at = () => 0,
    died = 0,
    unlike = () => undefined,
    onWrite = () => {},
    outlived = false,
    way = (door) => door,
    graceMs = 20,
    flows = [REVIEW],
    tag = "tag",
    leads = new AbortController().signal,
  }: {
    leads?: AbortSignal;
    flows?: readonly Flow[];
    /** Of what this core writes. What was there before has "tag". */
    tag?: string;
    begun?: readonly Entry[];
    /** How long ago each of them was written. */
    at?: (entry: Entry) => number;
    /** How long ago the core that wrote them was gone, when it was not this one. */
    died?: number;
    /** Whoever works did not die with the core before this one. */
    outlived?: boolean;
    /** What the core calls in place of the door itself. */
    way?: (door: Door) => Door;
    graceMs?: number;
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
      void door.start({ ...entry, name: `played/${nameOf(entry.run)}/tag` });
  const led = lead(
    {
      flows,
      door: way({
        ...door,
        stop: (name) => {
          log.push(`stop ${name.replace("played/", "").replace("/tag", "")}`);
          return door.stop(name);
        },
      }),
      write: async (entries) => {
        onWrite([...journal, ...entries]);
        journal.push(...entries);
        for (const entry of entries)
          log.push(
            "run" in entry ? `${entry.kind} ${nameOf(entry.run)}` : entry.kind,
          );
        const stopped = stop?.(journal);
        if (stopped) led.stop(stopped);
        return tag;
      },
      fits: (value) => OUTCOME.holds(value),
      leads,
      alive: (name) => alive.push(name),
      graceMs,
      answerMs: 20,
    },
    asRead(begun, at, died),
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

const ANN: Stopped = { by: "a person", person: PLAYED_PERSON };

test.each(Object.entries<Case>(CASES))(
  "CORE-TRY: what was played is what happens: %s",
  async (_, told) => {
    const played = playCase(told, { terms: TERMS });
    const journal = await reviewOf(told).led.ended;
    expect(reasonsIn(journal)).toEqual(reasonsIn(played.journal));
    expect(contentsOf(journal)).toEqual(played.message);
  },
);

test("ARCH-CORE-JOURNAL: a run is written down before it is started", async () => {
  const { led, log, alive } = reviewOf(CASES["reviewer-silent"]);
  await led.ended;
  const started = log.filter((line) => line.startsWith("start "));
  expect(started).toHaveLength(12);
  for (const line of started) {
    const planned = log.indexOf(line.replace("start", "planned"));
    expect(planned).toBeGreaterThanOrEqual(0);
    expect(planned).toBeLessThan(log.indexOf(line));
  }
  expect(alive).toContain("played/look.bugs/1/tag");
});

test("ARCH-CORE-JOURNAL: killed after every kind of entry, it ends with the same message", async () => {
  const told = CASES["reviewer-silent"];
  const played = playCase(told, { terms: TERMS });
  const whole = played.journal;
  const { shown, leftOut, gaps } = played.message;
  // Each time a core that knows nothing but the journal, and nobody behind the door any more.
  const ends = whole.slice(1, -1).map(async (_, at) => {
    const begun = whole.slice(0, at + 1);
    const finished = begun.flatMap((entry) =>
      entry.kind === "ended" ? [`start played/${nameOf(entry.run)}/tag`] : [],
    );
    const { led, calls } = reviewOf(told, { begun });
    const journal = await led.ended;
    expect(contentsOf(journal)).toMatchObject({ shown, leftOut, gaps });
    expect(calls.filter((call) => finished.includes(call))).toEqual([]);
  });
  await Promise.all(ends);
});

test("ARCH-CORE-MONEY: the time of a task ends its agents, and the message tells what was found by then", async () => {
  const told = CASES["all-well"];
  const task = reviewOf(told, {
    begun: begunBy(told, { ...TERMS, timeMs: 60 }),
    unlike: ({ run }) => (run.item === "naming" ? "works on" : undefined),
  });
  const journal = await task.led.ended;
  expect(journal).toContainEqual({
    kind: "ended",
    run: { step: "look", item: "naming", number: 1 },
    outcome: {
      status: "failed",
      cause: "limit",
      about: "task-time",
      microDollars: 7,
    },
  });
  expect(contentsOf(journal)).toMatchObject({
    end: "failed",
    shown: [],
    leftOut: [{ item: "f1", why: "not verified" }],
    gaps: [
      { branch: "look.naming", why: "limit: task-time" },
      { branch: "verify", why: "no time" },
      { branch: "select", why: "a step before it failed" },
    ],
    tries: { number: 1 },
  });
  expect(journal.filter((entry) => !ENTRY.holds(entry))).toEqual([]);
});

test("ARCH-CORE-MONEY: when the time of a task was used up before a restart, no agent starts after it", async () => {
  const told = CASES["all-well"];
  const whole = playCase(told, { terms: { ...TERMS, timeMs: 100 } }).journal;
  const at = whole.findIndex(({ kind }) => kind === "ended");
  const task = reviewOf(told, {
    begun: whole.slice(0, at + 1),
    at: (entry) => (entry.kind === "ended" ? 10 : 160),
  });
  const journal = await task.led.ended;
  expect(task.log.slice(0, 2)).toEqual(["out of time", "not started"]);
  expect(task.log.filter((line) => line.startsWith("start "))).toEqual([
    "start message/1",
  ]);
  expect(contentsOf(journal)).toMatchObject({
    end: "failed",
    gaps: expect.arrayContaining([{ branch: "look", why: "no time" }]),
  });
});

test("ARCH-CORE-RESTART: a run that outlived the core has only what is left of its time, without the time nobody led", async () => {
  const told = CASES["all-well"];
  // Of its ten minutes it worked nearly all, long after the last entry. After that nothing led for a day.
  const day = 86_400_000;
  const begunAt = (ms: number) =>
    reviewOf(told, {
      begun: halfway(),
      outlived: true,
      unlike: ({ run }) => (run.item === "naming" ? "works on" : undefined),
      at: (entry) => day + ms + (entry.kind === "planned" ? 0 : 5),
      died: day,
    });
  const nearlyOver = begunAt(599_900);
  const journal = await nearlyOver.led.ended;
  expect(contentsOf(journal).gaps).toEqual([
    { branch: "look.naming", why: "limit: time" },
  ]);
  const hasTime = begunAt(1_000);
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(ofNaming(hasTime.log)).toEqual(["start look.naming/1"]);
  hasTime.led.stop(ANN);
  await hasTime.led.ended;
});

test("ARCH-CORE-MONEY: the time a task worked under a core that died counts, also when that one wrote nothing more", async () => {
  const told = CASES["all-well"];
  const hour = 3_600_000;
  const look = { microDollars: 500_000, timeMs: 2 * hour };
  const limits = { ...TERMS.limits, look };
  const terms = { ...TERMS, timeMs: hour, limits };
  const whole = playCase(told, { terms }).journal;
  const at = whole.findIndex(
    (entry) => entry.kind === "planned" && nameOf(entry.run) === "sort/1",
  );
  const task = reviewOf(told, {
    // Both reviewers began, and only one has ended.
    begun: whole.slice(0, at - 1),
    outlived: true,
    unlike: ({ run }) => (run.item === "naming" ? "works on" : undefined),
    // Away for a day, after 50 milliseconds less than its hour.
    at: () => 24 * hour + hour - 50,
    died: 24 * hour,
  });
  await expect.poll(() => task.log).toContain("out of time");
  expect(contentsOf(await task.led.ended).gaps).toContainEqual({
    branch: "look.naming",
    why: "limit: task-time",
  });
});

test("CORE-TASK: the pause before another try goes on after a restart, and does not begin anew", async () => {
  const told = CASES["nobody-answers-for-a-while"];
  const whole = playCase(told).journal;
  const next = whole.findIndex(({ kind }) => kind === "another try");
  const begun = whole.slice(0, next);
  // Ten minutes were planned, and the service was away for most of them.
  const ago = (ms: number) => (entry: Entry) =>
    entry.kind === "waits" ? ms : 700_000;
  // Measured from before it is led, so a computer that is busy only makes it longer.
  const began = performance.now();
  let goesOn: number | undefined;
  const late = reviewOf(told, {
    begun,
    at: ago(599_900),
    onWrite: () => (goesOn ??= performance.now()),
  });
  await late.led.ended;
  expect((goesOn ?? 0) - began).toBeGreaterThanOrEqual(99);
  expect(contentsOf(await late.led.ended)).toMatchObject({
    end: "ok",
    shown: ["f1"],
  });
  const early = reviewOf(told, { begun, at: ago(1_000) });
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(early.log).toEqual([]);
  early.led.stop({ by: "a newer task" });
  expect((await early.led.ended).at(-1)).toEqual({
    kind: "closed",
    end: "stopped",
  });
});

/** Two reviewers with the sums of a release, and a gateway that goes away while both work. */
function withoutGateway(
  begun?: readonly Entry[],
  askCostMs = 60_000,
  leads = new AbortController().signal,
) {
  const gateway = { away: true };
  const terms = {
    ...termsFor({ reviewers: [{ name: "bugs" }, { name: "naming" }] }),
    task: "played",
    pausesMs: [1, 1],
    askCostMs,
  };
  const task = reviewOf(CASES["all-well"], {
    leads,
    begun: begun ?? [{ kind: "begun", terms }],
    unlike: ({ run }) =>
      run.step === "look" && run.number === 1
        ? { status: "failed", cause: "broke", microDollars: undefined }
        : undefined,
    way: (door) => ({
      ...door,
      cost: async () => {
        if (gateway.away) throw new Error("the gateway does not answer");
        return { microDollars: 400_000 };
      },
    }),
  });
  return { task, gateway };
}

const LOOKS_AGAIN = ["start look.bugs/2", "start look.naming/2"];

test("ARCH-CORE-MONEY: the gateway goes away in the middle, and the second try is paid from the money that was held and came back", async () => {
  const { task, gateway } = withoutGateway();
  await expect.poll(() => task.log).toContain("ended message/1");
  // The pause of one millisecond is long over.
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(task.log).not.toContain("another try");
  gateway.away = false;
  const journal = await task.led.ended;
  const again = task.log.indexOf("another try");
  expect(task.log.slice(0, again)).toEqual(
    expect.arrayContaining(["priced look.bugs/1", "priced look.naming/1"]),
  );
  expect(task.log.slice(again)).toEqual(expect.arrayContaining(LOOKS_AGAIN));
  expect(contentsOf(journal)).toMatchObject({ end: "ok", gaps: [] });
  // Twice 0.40 for the runs that failed, and twice 0.40 for those that did it.
  expect(countedIn(journal, "look")).toBe(1_600_000);
  expect(journal.filter((entry) => !ENTRY.holds(entry))).toEqual([]);
});

test("ARCH-CORE-MONEY: after a restart what the failed runs cost is asked for again", async () => {
  const first = withoutGateway();
  await expect.poll(() => first.task.log).toContain("ended message/1");
  first.task.led.stop({ by: "a newer task" });
  const journal = await first.task.led.ended;
  const stopped = journal.findIndex(({ kind }) => kind === "stopped");
  const second = withoutGateway(journal.slice(0, stopped));
  second.gateway.away = false;
  await second.task.led.ended;
  expect(second.task.log).toEqual(expect.arrayContaining(LOOKS_AGAIN));
});

test("ARCH-CORE-MONEY: what the runs of a task cost is asked for also after it was stopped and has closed, and then that is what counts", async () => {
  const { task, gateway } = withoutGateway();
  await expect.poll(() => task.log).toContain("ended message/1");
  task.led.stop({ by: "a newer task" });
  const ended = await task.led.ended;
  expect(ended.at(-1)).toEqual({ kind: "closed", end: "stopped" });
  expect(countedIn(ended, "look")).toBe(4_000_000);
  gateway.away = false;
  const priced = await task.led.priced;
  expect(countedIn(priced, "look")).toBe(800_000);
  expect(task.log.slice(-2).toSorted()).toEqual([
    "priced look.bugs/1",
    "priced look.naming/1",
  ]);

  // The core was started again before anybody answered.
  const after = withoutGateway(ended);
  expect(await after.task.led.ended).toEqual(ended);
  expect(after.task.log).toEqual([]);
  after.gateway.away = false;
  expect(countedIn(await after.task.led.priced, "look")).toBe(800_000);
  expect(after.task.calls).toEqual([]);
});

test.each<readonly [string, Outcome]>([
  ["was cancelled", { status: "cancelled", microDollars: undefined }],
  [
    "nobody could stop",
    { status: "cancelled", stop: "not confirmed", microDollars: undefined },
  ],
  [
    "reached its limit",
    {
      status: "failed",
      cause: "limit",
      about: "time",
      microDollars: undefined,
    },
  ],
  ["did its work", { status: "ok", microDollars: undefined }],
])(
  "ARCH-CORE-MONEY: what a run cost that %s is asked for like any other, also after a restart, and then that is what counts",
  async (_name, outcome) => {
    const run = { step: "look", item: "bugs", number: 1 };
    const terms = {
      ...termsFor({ reviewers: [{ name: "bugs" }] }),
      task: "played",
    };
    const limit = { microDollars: 2_000_000, timeMs: 60_000 };
    const { led, calls } = reviewOf(CASES["all-well"], {
      begun: [
        { kind: "begun", terms },
        { kind: "planned", run, from: [], because: "flow", limit },
        { kind: "stopped", stopped: { by: "a newer task" } },
        { kind: "ended", run, outcome },
        { kind: "closed", end: "stopped" },
      ],
      way: (door) => ({ ...door, cost: async () => ({ microDollars: 30 }) }),
    });
    expect(countedIn(await led.ended)).toBe(2_000_000);
    expect(countedIn(await led.priced)).toBe(30);
    expect(calls).toEqual([]);
  },
);

test("ARCH-CORE-MONEY: the asking after the end of a task has an end, too", async () => {
  const { task } = withoutGateway(undefined, 150);
  await expect.poll(() => task.log).toContain("ended message/1");
  task.led.stop({ by: "a newer task" });
  await task.led.ended;
  expect(countedIn(await task.led.priced, "look")).toBe(4_000_000);
  expect(task.log).toContain("priced look.bugs/1");
});

test("ARCH-CORE-DATABASE: a core that was replaced asks for no price any more", async () => {
  const leads = new AbortController();
  const { task } = withoutGateway(undefined, 60_000, leads.signal);
  await expect.poll(() => task.log).toContain("ended message/1");
  task.led.stop({ by: "a newer task" });
  await task.led.ended;
  const replaced = new Error("another core has led since");
  leads.abort(replaced);
  await expect(task.led.priced).rejects.toBe(replaced);
});

test("ARCH-CORE-MONEY: the wait for what a run cost has an end, and then its whole limit is spent", async () => {
  const { task } = withoutGateway(undefined, 50);
  const journal = await task.led.ended;
  expect(journal).toContainEqual({
    kind: "priced",
    run: { step: "look", item: "bugs", number: 1 },
    microDollars: undefined,
  });
  expect(journal.at(-1)).toEqual({
    kind: "closed",
    end: "failed",
    cause: "can pass",
  });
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
    "stop played/look.naming/1/tag",
    "start played/look.naming/2/tag",
  ]);
  expect(reasonsIn(journal)).toContain(
    "look.naming/2 from look.naming/1 because restart",
  );
});

test("ARCH-CORE-DATABASE: outside, a run has the tag it was planned with, so its name does not come again", async () => {
  const task = reviewOf(CASES["all-well"], { begun: halfway(), tag: "new" });
  await task.led.ended;
  expect(task.calls.filter((call) => call.includes("look"))).toEqual([
    "stop played/look.naming/1/tag",
    "start played/look.naming/2/new",
  ]);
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
  await door.start({ ...entry, name: "played/look.naming/1/tag" });
  const journal = await lead(
    {
      flows: [REVIEW],
      door,
      write: async () => "tag",
      fits: (value) => OUTCOME.holds(value),
      leads: new AbortController().signal,
      alive: () => {},
      graceMs: 20,
      answerMs: 20,
    },
    asRead(begun),
  ).ended;
  expect(calls.filter((call) => call.includes("look"))).toEqual([
    "start played/look.naming/1/tag",
  ]);
  expect(contentsOf(journal).gaps).toEqual([]);
});

const NEWER: Flow = {
  ...REVIEW,
  version: 2,
  steps: [{ id: "split", by: "tool" }, ...REVIEW.steps],
};

test("ARCH-CORE-VERSIONS: a release that carries the older version as well goes on by its steps", async () => {
  const begun = halfway();
  const task = reviewOf(CASES["all-well"], { begun, flows: [NEWER, REVIEW] });
  const journal = await task.led.ended;
  expect(task.log.join()).not.toContain("split");
  expect(contentsOf(journal)).toMatchObject({ end: "ok", shown: ["f1"] });
});

test("ARCH-CORE-VERSIONS: a release without the version a task began with ends it, and leads it by no other steps", async () => {
  const task = reviewOf(CASES["all-well"], {
    begun: halfway(),
    outlived: true,
    unlike: ({ run }) => (run.item === "naming" ? "works on" : undefined),
    flows: [NEWER],
  });
  const journal = await task.led.ended;
  expect(task.log.slice(1)).toEqual([
    "stopped",
    "stop look.naming/1",
    "ended look.naming/1",
    "closed",
  ]);
  expect(contentsOf(journal)).toMatchObject({
    end: "stopped",
    stopped: { by: "an update" },
  });
  // What it had cost by then is known.
  expect(journal.at(-2)).toMatchObject({ outcome: { microDollars: 7 } });
  expect(drawGraph(journal)).toContain("stopped by an update");
  expect(journal.filter((entry) => !ENTRY.holds(entry))).toEqual([]);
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

test("CORE-STOP: a stop goes out at once, also while nobody says whether the run still works", async () => {
  const { led, log } = reviewOf(CASES["all-well"], {
    begun: [...halfway(), { kind: "stopped", stopped: ANN }],
    outlived: true,
    way: (door) => ({ ...door, state: () => new Promise(() => {}) }),
  });
  // Far less than the wait for one answer.
  await new Promise((resolve) => setImmediate(resolve));
  expect(ofNaming(log)).toEqual(["start look.naming/1", "stop look.naming/1"]);
  expect(await led.ended).toContainEqual({
    kind: "ended",
    run: { step: "look", item: "naming", number: 1 },
    outcome: { status: "cancelled", microDollars: 7 },
  });
});

test("ARCH-CORE-DOOR: a question through the door does not wait as long as a run that puts its work away", async () => {
  const { led } = reviewOf(CASES["all-well"], {
    begun: halfway(),
    outlived: true,
    graceMs: 60_000,
    way: (door) => ({
      ...door,
      state: (name) =>
        name === NAMING ? new Promise(() => {}) : door.state(name),
    }),
  });
  const began = performance.now();
  expect(contentsOf(await led.ended).end).toBe("ok");
  expect(performance.now() - began).toBeLessThan(5_000);
});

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

const withNamingIn = (timeMs: number): Terms => ({
  ...TERMS,
  limits: {
    ...PLAYED_TERMS.limits,
    "look.naming": { microDollars: 500_000, timeMs },
  },
});

test.each([
  ["works on", 7],
  ["does not listen", undefined],
  ["never starts", undefined],
] as const)(
  "ARCH-CORE-MONEY: a run that %s is ended by the clock of the core",
  async (behaviour, microDollars) => {
    const told = CASES["all-well"];
    const task = reviewOf(told, {
      begun: begunBy(told, withNamingIn(20)),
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

test("ARCH-CORE-RESTART: a run that was cancelled by nobody here was interrupted, and what it cost counts", async () => {
  const task = reviewOf(CASES["all-well"], {
    unlike: ({ name }) =>
      name === NAMING ? { status: "cancelled", microDollars: 3 } : undefined,
  });
  const journal = await task.led.ended;
  expect(journal).toContainEqual({
    kind: "ended",
    run: { step: "look", item: "naming", number: 1 },
    outcome: { status: "lost", microDollars: 3 },
  });
  expect(reasonsIn(journal)).toContain(
    "look.naming/2 from look.naming/1 because restart",
  );
});

test("ARCH-CORE-RESTART: a run that was interrupted three times in a row in each try has failed, and the message says why", async () => {
  const task = reviewOf(CASES["all-well"], {
    unlike: ({ run }) =>
      run.item === "naming"
        ? { status: "cancelled", microDollars: 3 }
        : undefined,
  });
  const journal = await task.led.ended;
  expect(task.log.filter((line) => line.startsWith("start look.n"))).toEqual(
    Array.from({ length: 9 }, (_, at) => `start look.naming/${at + 1}`),
  );
  expect(contentsOf(journal)).toMatchObject({
    end: "partial",
    shown: ["f1"],
    gaps: [{ branch: "look.naming", why: "interrupted 3 times in a row" }],
    tries: { number: 3 },
  });
});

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

const NAMING = "played/look.naming/1/tag";

/** The way to the first run of one reviewer breaks: these calls fail so many times. */
function breaking(
  calls: Partial<
    Record<"listen" | "result" | "state" | "stop" | "cost", number>
  >,
): (door: Door) => Door {
  const left = { listen: 0, result: 0, state: 0, stop: 0, cost: 0, ...calls };
  const pass = (call: keyof typeof left, name: string): void => {
    if (name !== NAMING || left[call] === 0) return;
    left[call] -= 1;
    throw new Error("the connection was reset");
  };
  return (door) => ({
    ...door,
    listen: async (name, alive) => {
      pass("listen", name);
      await door.listen(name, alive);
    },
    result: async (name) => {
      pass("result", name);
      return door.result(name);
    },
    state: async (name) => {
      pass("state", name);
      return door.state(name);
    },
    cost: async (name) => {
      pass("cost", name);
      return door.cost(name);
    },
    stop: async (name) => {
      pass("stop", name);
      await door.stop(name);
    },
  });
}

const ofNaming = (log: readonly string[]): readonly string[] =>
  log.filter((line) => /^(?:start|stop) look\.naming/.test(line));

test("ARCH-CORE-DOOR: a run that still works after the way to it broke is listened to again", async () => {
  const task = reviewOf(CASES["all-well"], { way: breaking({ listen: 2 }) });
  const journal = await task.led.ended;
  expect(ofNaming(task.log)).toEqual(["start look.naming/1"]);
  expect(contentsOf(journal)).toMatchObject({ end: "ok", gaps: [] });
});

test("CORE-STOP: a stop goes out at once, also while the way to a run is broken", async () => {
  const task = reviewOf(CASES["all-well"], {
    unlike: ({ name }) => (name === NAMING ? "works on" : undefined),
    way: (door) => ({
      ...door,
      // A sign of life each time, and then it breaks: this alone never ends it.
      listen: async (name, alive) => {
        if (name !== NAMING) return door.listen(name, alive);
        alive();
        throw new Error("the connection was reset");
      },
    }),
  });
  const signs = () => task.alive.filter((name) => name === NAMING).length;
  await expect.poll(signs).toBeGreaterThan(4);
  expect(ofNaming(task.log)).toEqual(["start look.naming/1"]);
  task.led.stop(ANN);
  const journal = await task.led.ended;
  expect(ofNaming(task.log)).toEqual([
    "start look.naming/1",
    "stop look.naming/1",
  ]);
  expect(contentsOf(journal).end).toBe("stopped");
});

test("ARCH-CORE-JOURNAL: when the way to a run stays broken, it is stopped before the next one starts", async () => {
  const task = reviewOf(CASES["all-well"], {
    unlike: ({ name }) => (name === NAMING ? "works on" : undefined),
    way: breaking({ listen: ALWAYS }),
  });
  const journal = await task.led.ended;
  expect(ofNaming(task.log)).toEqual([
    "start look.naming/1",
    "stop look.naming/1",
    "start look.naming/2",
  ]);
  // It could still say what it cost.
  expect(journal).toContainEqual({
    kind: "ended",
    run: { step: "look", item: "naming", number: 1 },
    outcome: { status: "failed", cause: "broke", microDollars: 7 },
  });
  expect(contentsOf(journal).end).toBe("ok");
});

test("ARCH-CORE-DOOR: a result that does not come the first time is asked for again, and not paid again", async () => {
  const task = reviewOf(CASES["all-well"], { way: breaking({ result: 2 }) });
  const journal = await task.led.ended;
  expect(ofNaming(task.log)).toEqual(["start look.naming/1"]);
  expect(contentsOf(journal)).toMatchObject({ end: "ok", gaps: [] });
});

test("ARCH-CORE-RESTART: whoever cannot be asked right after a restart is asked again", async () => {
  const task = reviewOf(CASES["all-well"], {
    begun: halfway(),
    outlived: true,
    way: breaking({ state: 2 }),
  });
  await task.led.ended;
  expect(ofNaming(task.log)).toEqual(["start look.naming/1"]);
});

test("ARCH-CORE-JOURNAL: a run that was silent and was replaced answers after all, and the journal says that it was refused", async () => {
  const seen: string[] = [];
  const until = (what: string) => expect.poll(() => seen).toContain(what);
  const task = reviewOf(CASES["all-well"], {
    begun: begunBy(CASES["all-well"], withNamingIn(20)),
    unlike: ({ name }) => (name === NAMING ? "does not listen" : undefined),
    way: (door) => ({
      ...door,
      listen: async (name, alive) => {
        if (name === NAMING) return until("ended look.naming/1");
        // The task is still under way when the answer comes.
        if (name.includes("verify")) await until("too late look.naming/1");
        await door.listen(name, alive);
      },
      result: async (name) =>
        name === NAMING && seen.includes("ended look.naming/1")
          ? { status: "ok", microDollars: 1 }
          : door.result(name),
      state: async (name) => (name === NAMING ? "ended" : door.state(name)),
    }),
    onWrite: (journal) => {
      for (const entry of journal)
        if ("run" in entry) seen.push(`${entry.kind} ${nameOf(entry.run)}`);
    },
  });
  const journal = await task.led.ended;
  const run = { step: "look", item: "naming", number: 1 };
  expect(journal).toContainEqual({ kind: "too late", run });
  expect(contentsOf(journal).shown).toEqual(["f1"]);
  expect(drawGraph(journal)).toContain("its result came too late");
  expect(journal.filter((entry) => !ENTRY.holds(entry))).toEqual([]);
});

const ALWAYS = Number.POSITIVE_INFINITY;

test.each<[string, Parameters<typeof breaking>[0]]>([
  ["the way to a run breaks", { listen: ALWAYS, stop: ALWAYS }],
  ["the result never comes", { result: ALWAYS, stop: ALWAYS }],
  ["nobody can say what became of a run", { state: ALWAYS, stop: ALWAYS }],
])(
  "ARCH-CORE-RESTART: %s and no stop is confirmed, so nothing takes its place",
  async (_, calls) => {
    const task = reviewOf(CASES["all-well"], {
      begun: halfway(),
      outlived: true,
      // One that ends by itself says so when it is asked, also when nobody could listen to it.
      unlike: ({ name }) =>
        name === NAMING && calls.listen ? "works on" : undefined,
      // Nor does anybody say what it cost.
      way: breaking({ ...calls, cost: ALWAYS }),
    });
    const journal = await task.led.ended;
    expect(ofNaming(task.log)).toEqual(["start look.naming/1"]);
    expect(contentsOf(journal)).toMatchObject({
      end: "partial",
      shown: ["f1"],
      gaps: [
        { branch: "look.naming", why: "nobody knows whether it still works" },
      ],
      runs: { naming: 1 },
    });
    expect(drawGraph(journal)).toContain(
      "look.naming/1: nobody knows whether it still works, price unknown, $0.50 counted",
    );
    expect(journal.filter((entry) => !ENTRY.holds(entry))).toEqual([]);
  },
);

test.each<[string, unknown, number | undefined]>([
  ["a part of a millionth", { status: "ok", microDollars: 1234.5 }, undefined],
  [
    "the name of a file",
    {
      status: "ok",
      microDollars: 9,
      handed: [{ item: "src/pay.ts", from: [] }],
    },
    9,
  ],
  ["a field nobody knows", { status: "ok", microDollars: 9, next: "me" }, 9],
  ["a sentence", "I found nothing", undefined],
  ["nothing", undefined, undefined],
])(
  "CORE-TASK: one result that the journal does not take, with %s in it, is unreadable and the others count",
  async (_, given, microDollars) => {
    const task = reviewOf(CASES["all-well"], {
      way: (door) => ({
        ...door,
        result: async (name) => (name === NAMING ? given : door.result(name)),
      }),
    });
    const journal = await task.led.ended;
    expect(journal).toContainEqual({
      kind: "ended",
      run: { step: "look", item: "naming", number: 1 },
      outcome: { status: "failed", cause: "unreadable", microDollars },
    });
    expect(contentsOf(journal)).toMatchObject({
      end: "partial",
      shown: ["f1"],
      gaps: [{ branch: "look.naming", why: "unreadable" }],
    });
    expect(journal.filter((entry) => !ENTRY.holds(entry))).toEqual([]);
  },
);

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
  expect(task.calls).toContain("stop played/look.naming/1/tag");
});

/** Another core took over while one reviewer works and the other one does not even listen. */
test.each<[string, "a write is refused" | "it only hears it"]>([
  ["when its write is refused", "a write is refused"],
  ["while it has nothing to write", "it only hears it"],
])(
  "ARCH-CORE-DATABASE: a core that was replaced stops leading %s, and stops no run",
  async (_, how) => {
    const replaced = new Error("another core has led since");
    const leads = new AbortController();
    const task = reviewOf(CASES["all-well"], {
      leads: leads.signal,
      begun: begunBy(CASES["all-well"], withNamingIn(150)),
      unlike: ({ run }) => {
        if (run.step !== "look") return undefined;
        return run.item === "bugs" && how === "a write is refused"
          ? undefined
          : "works on";
      },
      onWrite: (journal) => {
        if (!journal.some((one) => one.kind === "ended" && one.run.item))
          return;
        leads.abort(replaced);
        throw replaced;
      },
    });
    const ended = task.led.ended.catch((error: unknown) => error);
    await expect.poll(() => task.log).toContain("start look.naming/1");
    if (how === "it only hears it") leads.abort(replaced);
    expect(await ended).toBe(replaced);
    // Longer than the limit of a run and every wait for an answer.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(task.log.filter((line) => line.startsWith("stop "))).toEqual([]);
    expect(task.log.filter((line) => line.startsWith("start "))).toHaveLength(
      3,
    );
  },
);
