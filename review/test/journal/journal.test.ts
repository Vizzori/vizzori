import { describe, expect, onTestFinished, test } from "vitest";
import { Key } from "../../src/access/access.ts";
import { lead, type Led } from "../../src/decider/lead.ts";
import {
  CASES,
  PLAYED_TERMS,
  playCase,
  standInFor,
} from "../../src/decider/review/cases.ts";
import { REVIEW } from "../../src/decider/review/flow.ts";
import type { Entry, Origin, Outcome } from "../../src/flow/journal.ts";
import {
  journalOf,
  type Journal,
  type Task,
} from "../../src/journal/journal.ts";
import {
  beginShift,
  Replaced,
  type Shift,
} from "../../src/journal/postgres/shift.ts";
import { makeDatabase, NO_POSTGRES, through, using } from "./test-database.ts";
import { OUTCOME } from "../../src/journal/entries.ts";
import { standIn, type StandIn } from "../decider/stand-in.ts";
import { peopleOf } from "../../src/journal/people.ts";
import { connect } from "../../src/journal/postgres/database.ts";
import { mustBeOurs, NoSession } from "../../src/journal/postgres/session.ts";
import { poolerTo, type Pool } from "./pooler.ts";
import { wireTo } from "./wire.ts";

const WORK: Origin = {
  host: "code.example",
  repository: "4711",
  subject: "pull-42",
  version: "c0ffee",
  trigger: "round",
};
/** Of another pull request: a newer commit of the same one would end the task. */
const OTHER: Origin = { ...WORK, subject: "pull-43", version: "decade" };

interface Core {
  readonly shift: Shift;
  readonly whole: Journal;
  /** For tests in which every task is there to be led. */
  readonly journal: {
    begin(...asked: Parameters<Journal["begin"]>): Promise<Task>;
    open(): Promise<readonly Task[]>;
  };
  /** What it waited for, each time once. */
  readonly waited: readonly string[];
  /** Why the database did not go on, by the code it gave, each time. */
  readonly causes: readonly (string | undefined)[];
  readonly gone: AbortController;
}

/** A core that can lead. It is gone when the test is over. */
async function coreOn(
  address: Key,
  pauseMs = 20,
  signMs = 60_000,
  onWait: () => void = () => undefined,
): Promise<Core> {
  const waited: string[] = [];
  const causes: (string | undefined)[] = [];
  const gone = new AbortController();
  const shift = await beginShift({
    address,
    pauseMs,
    signMs,
    signal: gone.signal,
    hear: (what, cause) => {
      if (waited.at(-1) !== what) waited.push(what);
      onWait();
      if (what === "the database") causes.push(cause);
    },
  });
  onTestFinished(async () => {
    gone.abort();
    await shift.end();
  });
  const whole = journalOf(shift);
  const journal: Core["journal"] = {
    begin: async (...asked) => {
      const found = await whole.begin(...asked);
      if (found.is !== "to lead") throw new Error(`the task is ${found.is}`);
      return found.task;
    },
    // As after a restart, where nobody leads anything yet.
    open: async () => {
      const { tasks, aside } = await journalOf(shift).open();
      expect(aside).toEqual([]);
      return tasks;
    },
  };
  return { shift, whole, journal, waited, causes, gone };
}

const PLANNED: Entry = {
  kind: "planned",
  run: { step: "collect", item: undefined, number: 1 },
  from: [],
  because: "flow",
  limit: { microDollars: 0, timeMs: 1 },
};
const entriesOf = (task: Task | undefined): readonly Entry[] =>
  (task?.entries ?? []).map(({ entry }) => entry);

/** OTHER, by hand. */
const ADDS_A_TASK = `insert into core.tasks (host, repository, subject, version, attempt, micro_dollars)
  values ('code.example', '4711', 'pull-43', 'decade', 1, 0)`;

const ended = (outcome: Outcome): Entry => ({
  kind: "ended",
  run: PLANNED.run,
  outcome,
});

describe.skipIf(NO_POSTGRES)("the journal", () => {
  test("CORE-TASK: asked twice for the same work, there is one task, and one who leads it", async () => {
    const { core } = await makeDatabase();
    const { whole, journal } = await coreOn(core);
    const asked = await Promise.all(
      [WORK, WORK, OTHER].map((work) => whole.begin(work, PLAYED_TERMS)),
    );
    const [first, second, third] = asked;
    if (first?.is !== "to lead") throw new Error("the first one leads");
    expect(second).toEqual({ is: "led already", name: "T1" });
    expect(third?.is).toBe("to lead");
    expect((await whole.open()).tasks).toEqual([]);
    expect((await journal.open()).map(({ name }) => name)).toEqual([
      "T1",
      "T2",
    ]);
    first.task.leave();
    const [again] = (await whole.open()).tasks;
    expect(again?.name).toBe("T1");
    await again?.write([{ kind: "closed", end: "failed" }]);
    expect(await whole.begin(WORK, PLAYED_TERMS)).toEqual({
      is: "over",
      name: "T1",
      stopped: undefined,
    });
  });

  const BY_ANN: Origin = { ...WORK, person: `p-${"a".repeat(32)}` };
  const closed: Entry = { kind: "closed", end: "stopped" };

  test("CORE-TASK: when a task is over, a person gets a further one for the same commit, and the round does not", async () => {
    const { core } = await makeDatabase();
    const { whole, journal } = await coreOn(core);
    const task = await journal.begin(WORK, PLAYED_TERMS);
    expect((await whole.begin(BY_ANN, PLAYED_TERMS)).is).toBe("led already");
    await task.write([
      { kind: "stopped", stopped: { by: "a newer task" } },
      closed,
    ]);
    expect((await whole.begin(WORK, PLAYED_TERMS)).is).toBe("over");
    const again = await journal.begin(BY_ANN, PLAYED_TERMS);
    expect(again.name).toBe("T2");
    expect(entriesOf(again)).toMatchObject([{ origin: BY_ANN }]);
    expect((await whole.begin(WORK, PLAYED_TERMS)).is).toBe("led already");
    await again.write([closed]);
    expect(await whole.begin(WORK, PLAYED_TERMS)).toMatchObject({
      is: "over",
      name: "T2",
    });
  });

  test("CORE-BUDGET: all commits of a pull request together cost no more in a day than they may", async () => {
    const { core, owner } = await makeDatabase();
    const { whole, journal } = await coreOn(core);
    const terms = {
      ...PLAYED_TERMS,
      microDollars: 1_000,
      microDollarsADay: 2_500,
    };
    const at = (version: string): Origin => ({ ...WORK, version });
    const spends = (microDollars: number): readonly Entry[] => [
      { ...PLANNED, limit: { microDollars, timeMs: 1 } },
      ended({ status: "ok", microDollars }),
      closed,
    ];
    await (await journal.begin(at("aaaaaa1"), terms)).write(spends(600));
    // It goes on, so all of its money counts.
    const second = await journal.begin(at("aaaaaa2"), terms);
    expect(await whole.begin(at("aaaaaa3"), terms)).toEqual({
      is: "no money today",
      spent: 1_600,
      most: 2_500,
    });
    // Another pull request has its own.
    const other = { ...at("aaaaaa3"), subject: "pull-43" };
    expect((await whole.begin(other, terms)).is).toBe("to lead");
    await second.write(spends(900));
    // Asked again it is there, once there is enough: 1500 and 1000.
    await (await journal.begin(at("aaaaaa3"), terms)).write(spends(1_000));
    expect((await whole.begin(at("aaaaaa4"), terms)).is).toBe("no money today");
    await using(owner, (database) =>
      database.ask(
        // One minute before the day began.
        `update core.entries set at = date_trunc('day', clock_timestamp(), 'UTC')
           - interval '1 minute' where task = 1`,
      ),
    );
    expect(await whole.begin(at("aaaaaa4"), terms)).toMatchObject({
      spent: 1_900,
    });
    await using(owner, (database) =>
      database.ask("update core.entries set at = at - interval '25 hours'"),
    );
    expect((await whole.begin(at("aaaaaa4"), terms)).is).toBe("to lead");
  });

  test("ARCH-CORE-MONEY: after a restart a task that is over is found again until it is known what its runs cost, and the day follows", async () => {
    const { core } = await makeDatabase();
    const one = await coreOn(core);
    const terms = {
      ...PLAYED_TERMS,
      microDollars: 1_000,
      microDollarsADay: 1_500,
    };
    const task = await one.journal.begin(WORK, terms);
    await task.write([
      { ...PLANNED, limit: { microDollars: 900, timeMs: 1 } },
      ended({ status: "failed", cause: "broke", microDollars: undefined }),
      closed,
    ]);
    // Whoever led it asks already.
    expect((await one.whole.open()).unpriced).toEqual([]);
    const newer = { ...WORK, version: "decade" };
    expect(await one.whole.begin(newer, terms)).toMatchObject({ spent: 900 });
    await one.shift.end();

    const { shift, whole } = await coreOn(core);
    const { tasks, unpriced } = await whole.open();
    expect(tasks).toEqual([]);
    expect(unpriced.map(({ name }) => name)).toEqual(["T1"]);
    expect((await whole.open()).unpriced).toEqual([]);
    expect((await whole.begin(WORK, terms)).is).toBe("over");
    await unpriced[0]?.write([
      { kind: "priced", run: PLANNED.run, microDollars: 100 },
    ]);
    expect((await journalOf(shift).open()).unpriced).toEqual([]);
    expect((await whole.begin(newer, terms)).is).toBe("to lead");
  });

  test("ARCH-CORE-MONEY: a run that was cancelled without a price counts in the day with what is said later, also after a restart", async () => {
    const { core } = await makeDatabase();
    const one = await coreOn(core);
    const terms = {
      ...PLAYED_TERMS,
      microDollars: 1_000,
      microDollarsADay: 1_500,
    };
    const task = await one.journal.begin(WORK, terms);
    await task.write([
      { ...PLANNED, limit: { microDollars: 900, timeMs: 1 } },
      ended({ status: "cancelled", microDollars: undefined }),
      closed,
    ]);
    // Whoever led it asks already.
    expect((await one.whole.open()).unpriced).toEqual([]);
    const newer = { ...WORK, version: "decade" };
    expect(await one.whole.begin(newer, terms)).toMatchObject({ spent: 900 });
    await one.shift.end();

    const { whole } = await coreOn(core);
    const { unpriced } = await whole.open();
    expect(unpriced.map(({ name }) => name)).toEqual(["T1"]);
    await unpriced[0]?.write([
      { kind: "priced", run: PLANNED.run, microDollars: 100 },
    ]);
    expect((await whole.begin(newer, terms)).is).toBe("to lead");
  });

  test("ARCH-CORE-MONEY: a task that nobody can read counts in the day with its own money, and not with that of the next one", async () => {
    const { owner, core } = await makeDatabase();
    const { whole, journal } = await coreOn(core);
    const terms = (microDollars: number) => ({
      ...PLAYED_TERMS,
      microDollars,
      microDollarsADay: 7_000_000,
    });
    (await journal.begin(WORK, terms(6_000_000))).leave();
    await using(owner, (database) =>
      database.ask('update core.entries set entry = \'{"kind": "moved"}\''),
    );
    expect(await whole.begin(BY_ANN, terms(2_000_000))).toEqual({
      is: "no money today",
      spent: 6_000_000,
      most: 7_000_000,
    });
    expect((await whole.begin(BY_ANN, terms(1_000_000))).is).toBe("to lead");
  });

  test("ARCH-CORE-DATABASE: the release before the money had a field can begin a task, and the day counts all of that money", async () => {
    const { owner, core } = await makeDatabase();
    const { shift, whole } = await coreOn(core);
    const terms = {
      ...PLAYED_TERMS,
      microDollars: 6_000_000,
      microDollarsADay: 7_000_000,
    };
    const begun = { kind: "begun", terms: { ...terms, task: "T1" } };
    // Word for word what that release writes.
    await shift.do(async (database, { number }) => {
      await database.ask(
        `insert into core.tasks (host, repository, subject, version, attempt)
         values ($1, $2, $3, $4, 1)`,
        [WORK.host, WORK.repository, WORK.subject, WORK.version],
      );
      await database.ask(
        "insert into core.entries (task, number, entry, form, shift) values (1, 1, $1, 1, $2)",
        [JSON.stringify({ ...begun, origin: WORK }), number],
      );
    });
    const spent = async (): Promise<unknown> =>
      whole.begin({ ...WORK, version: "decade" }, terms);
    const refused = { is: "no money today", most: 7_000_000 };
    expect(await spent()).toEqual({ ...refused, spent: 6_000_000 });

    const change = (what: string) =>
      using(owner, (database) =>
        database.ask(`update core.entries set ${what}`),
      );
    // Nobody can read it, and it still says how much it may cost.
    await change("form = 99");
    expect(await spent()).toEqual({ ...refused, spent: 6_000_000 });
    // Not even that. So it may be all there is for a day.
    await change('entry = \'{"kind": "moved"}\'');
    expect(await spent()).toEqual({ ...refused, spent: 7_000_000 });
  });

  test("CORE-BUDGET: a task that goes on since yesterday counts today with what it may still spend", async () => {
    const { owner, core } = await makeDatabase();
    const { whole, journal } = await coreOn(core);
    const terms = {
      ...PLAYED_TERMS,
      microDollars: 1_000,
      microDollarsADay: 1_500,
    };
    const newer = { ...WORK, version: "decade" };
    const old = await journal.begin(WORK, terms);
    await old.write([
      { ...PLANNED, limit: { microDollars: 300, timeMs: 1 } },
      ended({ status: "ok", microDollars: 300 }),
    ]);
    await using(owner, (database) =>
      database.ask("update core.entries set at = at - interval '25 hours'"),
    );
    // What it spent yesterday is not of this day, and the rest of its money is.
    expect(await whole.begin(newer, terms)).toEqual({
      is: "no money today",
      spent: 700,
      most: 1_500,
    });
    await old.write([closed]);
    expect((await whole.begin(newer, terms)).is).toBe("to lead");
  });

  test("CORE-TASK: when nobody can read a task, a person gets a further one, and only that one is led", async () => {
    const { owner, core } = await makeDatabase();
    const { whole, journal } = await coreOn(core);
    (await journal.begin(WORK, PLAYED_TERMS)).leave();
    const setForm = (form: number) =>
      using(owner, (database) =>
        database.ask("update core.entries set form = $1 where task = 1", [
          form,
        ]),
      );
    await setForm(99);
    expect((await whole.begin(WORK, PLAYED_TERMS)).is).toBe("set aside");
    expect((await journal.begin(BY_ANN, PLAYED_TERMS)).name).toBe("T2");
    // A later release could read it, and the work is under way already.
    await setForm(1);
    expect((await journal.open()).map(({ name }) => name)).toEqual(["T2"]);
  });

  test("CORE-TASK: a task that was set aside is ended by the newer commit once somebody can read it, and starts nothing", async () => {
    const { owner, core } = await makeDatabase();
    const first = await coreOn(core);
    const old = await first.journal.begin(WORK, PLAYED_TERMS);
    await old.write([PLANNED, ended({ status: "ok", microDollars: 0 })]);
    const setForm = (form: number) =>
      using(owner, (database) =>
        database.ask("update core.entries set form = $1 where task = 1", [
          form,
        ]),
      );
    await setForm(99);
    old.leave();
    const newer = { ...WORK, version: "decade" };
    await first.journal.begin(newer, PLAYED_TERMS);
    await first.shift.end();
    await setForm(1);

    const second = await coreOn(core);
    const [task, ...more] = await second.journal.open();
    expect(more.map(({ name }) => name)).toEqual(["T2"]);
    expect(entriesOf(more[0])).toHaveLength(1);
    if (task?.name !== "T1") throw new Error("the older one is there, too");
    const none = standIn(() => "works on");
    const journal = await leadIt(task, second, none).ended;
    expect(journal.at(-1)).toEqual({ kind: "closed", end: "stopped" });
    expect(journal).toContainEqual({
      kind: "stopped",
      stopped: { by: "a newer task" },
    });
    expect(none.calls).toEqual([]);
  });

  test("CORE-TASK: when a person asks for an older commit again, neither that task nor the one of the newer commit ends the other", async () => {
    const { core } = await makeDatabase();
    const { journal } = await coreOn(core);
    await (await journal.begin(WORK, PLAYED_TERMS)).write([closed]);
    const newer = { ...WORK, version: "decade" };
    await journal.begin(newer, PLAYED_TERMS);
    await journal.begin(BY_ANN, PLAYED_TERMS);
    const open = await journal.open();
    expect(open.map((task) => [task.name, task.entries.length])).toEqual([
      ["T2", 1],
      ["T3", 1],
    ]);
  });

  test("ARCH-CORE-VERSIONS: when an update ended the task, the round gets one further one", async () => {
    const { core } = await makeDatabase();
    const { whole, journal } = await coreOn(core);
    const task = await journal.begin(WORK, PLAYED_TERMS);
    await task.write([
      { kind: "stopped", stopped: { by: "an update" } },
      closed,
    ]);
    const again = await journal.begin(WORK, PLAYED_TERMS);
    expect(again.name).toBe("T2");
    await again.write([closed]);
    expect((await whole.begin(WORK, PLAYED_TERMS)).is).toBe("over");
  });

  test.each(Object.entries(CASES))(
    "ARCH-CORE-DATABASE: what is read again is what was written: %s",
    async (_, told) => {
      const [begun, ...entries] = playCase(told).journal;
      const { core } = await makeDatabase();
      const { journal } = await coreOn(core);
      const terms = begun?.kind === "begun" ? begun.terms : PLAYED_TERMS;
      const task = await journal.begin(WORK, terms);
      for (const entry of entries.slice(0, -1)) await task.write([entry]);
      const [open] = await journal.open();
      expect(entriesOf(open)).toEqual([
        { kind: "begun", terms: { ...terms, task: "T1" }, origin: WORK },
        ...entries.slice(0, -1),
      ]);
      await task.write(entries.slice(-1));
      expect(await journal.open()).toEqual([]);
    },
  );

  test("ARCH-CORE-DATABASE: a journal that somebody else went on with is not written over", async () => {
    const { core } = await makeDatabase();
    const { journal } = await coreOn(core);
    const [one, other] = [
      await journal.begin(WORK, PLAYED_TERMS),
      (await journal.open())[0],
    ];
    await one.write([PLANNED]);
    await expect(
      other?.write([{ kind: "closed", end: "failed" }]),
    ).rejects.toThrow("the journal of T1 goes on in another way");
    const [open] = await journal.open();
    expect(entriesOf(open).slice(1)).toEqual([PLANNED]);
  });
});

/** As behind something that gives each transaction another connection to Postgres. */
const losesTheRight = ({ shift }: Core): Promise<void> =>
  shift.do((database) => database.run("select pg_advisory_unlock_all()"));

describe.skipIf(NO_POSTGRES)("fields of their own", () => {
  test("ARCH-CORE-JOURNAL: the times of entries are read again, by one clock", async () => {
    const { core } = await makeDatabase();
    const { journal } = await coreOn(core);
    const task = await journal.begin(WORK, PLAYED_TERMS);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await task.write([PLANNED]);
    const [open] = await journal.open();
    const [begun, planned] = open?.entries ?? [];
    if (!open || !begun || !planned) throw new Error("two entries");
    expect(planned.at - begun.at).toBeGreaterThanOrEqual(90);
    expect(open.now.at).toBeGreaterThanOrEqual(planned.at);
    expect(open.now.at - planned.at).toBeLessThan(10_000);
    expect([begun.core, planned.core]).toEqual([open.now.core, open.now.core]);
  });

  test("ARCH-CORE-JOURNAL: how long a core led is known, also when it wrote nothing before it died", async () => {
    const { core } = await makeDatabase();
    const first = await coreOn(core, 20, 20);
    const task = await first.journal.begin(WORK, PLAYED_TERMS);
    await task.write([PLANNED]);
    await new Promise((resolve) => setTimeout(resolve, 400));
    await first.shift.end();
    await new Promise((resolve) => setTimeout(resolve, 200));
    const [open] = await (await coreOn(core)).journal.open();
    const [before, now, ...more] = open?.led ?? [];
    const [, planned] = open?.entries ?? [];
    if (!before || !now || !planned) throw new Error("two cores have led");
    expect(more).toEqual([]);
    expect(before.from).toBeLessThan(planned.at);
    expect(before.to - planned.at).toBeGreaterThanOrEqual(250);
    // Nobody led for a while.
    expect(now.from - before.to).toBeGreaterThanOrEqual(190);
    expect(now.to).toBeLessThanOrEqual(open?.now.at ?? 0);
  });

  test("ARCH-CORE-JOURNAL: the first entry says where the work is, what began it, who asked and whose money it is", async () => {
    const { owner, core } = await makeDatabase();
    const { shift, journal } = await coreOn(core);
    const person = await peopleOf(shift).idOf({ account: "ann", name: "Ann" });
    const origin = { ...WORK, person, team: "payments" };
    await journal.begin(origin, PLAYED_TERMS);
    await journal.begin(OTHER, PLAYED_TERMS);
    const rows = await using(owner, (database) =>
      database.ask(
        "select entry -> 'origin' as origin from core.entries order by task",
      ),
    );
    expect(rows).toEqual([{ origin }, { origin: OTHER }]);
  });

  test("ARCH-CORE-JOURNAL: a person is an id, and the name can be changed and taken away", async () => {
    const { core } = await makeDatabase();
    const people = peopleOf((await coreOn(core)).shift);
    const ann = { account: "code.example/ann", name: "Ann" };
    const id = await people.idOf(ann);
    expect(id).not.toMatch(/ann/i);
    expect(await people.nameOf(id)).toBe("Ann");
    expect(await people.idOf({ ...ann, name: "Anna" })).toBe(id);
    expect(await people.nameOf(id)).toBe("Anna");
    await people.forget(id);
    expect(await people.nameOf(id)).toBeUndefined();
    expect(await people.idOf(ann)).not.toBe(id);
  });

  test.each<[string, Origin]>([
    ["the name of a person", { ...WORK, person: "Ann" }],
    ["the name of a repository", { ...WORK, repository: "shop/pay" }],
    ["one that looks like a number", { ...WORK, repository: "dead-beef" }],
  ])("ARCH-CORE-JOURNAL: %s is not for the journal", async (_, origin) => {
    const { core } = await makeDatabase();
    const { journal } = await coreOn(core);
    await expect(journal.begin(origin, PLAYED_TERMS)).rejects.toThrow(
      /^not for the journal: origin\./,
    );
    expect(await journal.open()).toEqual([]);
  });
});

/** What a later release may have written after the first entry. */
const LATER: readonly (readonly [
  string,
  unknown,
  number,
  RegExp | undefined,
])[] = [
  [
    "a field that is new",
    {
      ...PLANNED,
      run: { ...PLANNED.run, machine: "m1" },
      colour: "red",
    },
    1,
    undefined,
  ],
  [
    "a kind of entry that is new",
    { kind: "moved", to: "m1" },
    1,
    /entry 2: it is not an object whose kind is one of begun/,
  ],
  [
    "a value that is new",
    { ...PLANNED, because: "full moon" },
    1,
    /entry 2: because must be one of flow/,
  ],
  [
    "a form that is new",
    PLANNED,
    2,
    /entry 2: it has form 2, and this release reads up to 1$/,
  ],
];

describe.skipIf(NO_POSTGRES)("an entry from a later release", () => {
  test.each(LATER)(
    "ARCH-CORE-DATABASE: with %s in it, the other tasks go on",
    async (_, entry, form, line) => {
      const { core } = await makeDatabase();
      const { shift, journal } = await coreOn(core);
      await journal.begin(WORK, PLAYED_TERMS);
      const other = await journal.begin(OTHER, PLAYED_TERMS);
      await shift.do((database, { number }) =>
        database.ask(
          "insert into core.entries (task, number, entry, form, shift) values (1, 2, $1, $2, $3)",
          [entry, form, number],
        ),
      );
      const { tasks, aside } = await journalOf(shift).open();
      expect(tasks.map(({ name }) => name)).toEqual(
        line === undefined ? ["T1", "T2"] : ["T2"],
      );
      expect(aside.map(({ name }) => name)).toEqual(
        line === undefined ? [] : ["T1"],
      );
      expect(aside[0]?.line ?? "").toMatch(line ?? /^$/);
      expect(aside[0]?.line ?? "").not.toMatch(/moon|m1|\n/);
      expect((await journalOf(shift).begin(WORK, PLAYED_TERMS)).is).toBe(
        line === undefined ? "to lead" : "set aside",
      );
      await other.write([PLANNED]);
    },
  );
});

/** Leads a review by the case in which all goes well. */
function leadIt(task: Task, { shift }: Core, behind?: StandIn): Led {
  const journal = [...entriesOf(task)];
  const { answer } = standInFor(CASES["all-well"]);
  const { door } = behind ?? standIn(({ run }) => answer(run, journal));
  return lead(
    {
      flows: [REVIEW],
      door,
      write: async (entries) => {
        const tag = await task.write(entries);
        journal.push(...entries);
        return tag;
      },
      fits: (value) => OUTCOME.holds(value),
      leads: shift.leads,
      alive: () => {},
      graceMs: 20,
      answerMs: 100,
    },
    task,
  );
}

describe.skipIf(NO_POSTGRES)("a field from a later release", () => {
  test("ARCH-CORE-DATABASE: it is passed over wherever it is, the task is led to its end, and nobody writes it again", async () => {
    const { core, owner } = await makeDatabase();
    const one = await coreOn(core);
    await one.journal.begin(WORK, PLAYED_TERMS);
    const run = { ...PLANNED.run, machine: "m1" };
    const later = [
      { ...PLANNED, run, colour: "red" },
      {
        kind: "ended",
        run,
        outcome: {
          status: "ok",
          microDollars: 0,
          handed: [{ item: "f1", from: [], colour: "red" }],
        },
      },
      {
        kind: "planned",
        run: { step: "look", item: "bugs", number: 1, machine: "m1" },
        from: ["collect/1"],
        because: "flow",
        limit: { microDollars: 500_000, timeMs: 600_000, tokens: 9 },
      },
    ];
    await one.shift.do((database, { number }) =>
      database.ask(
        `insert into core.entries (task, number, entry, form, shift)
         select 1, 1 + place, entry, 1, $2
         from jsonb_array_elements($1::jsonb) with ordinality as new (entry, place)`,
        [JSON.stringify(later), number],
      ),
    );
    const [task] = await one.journal.open();
    if (!task) throw new Error("it can be read");
    const ends = await leadIt(task, one).ended;
    expect(ends.at(-1)).toEqual({ kind: "closed", end: "ok" });
    const again = await using(owner, (database) =>
      database.ask(
        "select number from core.entries where entry::text ~ 'machine|colour|tokens'",
      ),
    );
    expect(again).toHaveLength(later.length);
    expect(JSON.stringify(task.entries)).not.toMatch(/machine|colour|tokens/);
  });
});

const SHA256 = "0".repeat(64);
const NOT_FOR_IT: Readonly<Record<string, Entry>> = {
  "the name of a file": ended({
    status: "ok",
    handed: [{ item: "f1", about: "src/pay.ts", from: [] }],
    microDollars: 0,
  }),
  "the name of a file without an ending": ended({
    status: "ok",
    left: [{ item: "Dockerfile", why: "outside the diff" }],
    microDollars: 0,
  }),
  "the name of a file in small letters": ended({
    status: "ok",
    left: [{ item: "makefile", why: "outside the diff" }],
    microDollars: 0,
  }),
  "the name of a file that is handed on": ended({
    status: "ok",
    handed: [{ item: "makefile", from: [] }],
    microDollars: 0,
  }),
  "a sentence of an agent": ended({
    status: "ok",
    left: [{ item: "f1", why: "I think pay() is wrong: see README.md" }],
    microDollars: 0,
  }),
  "code under review": ended({
    status: "ok",
    handed: [{ item: "if (a) b();", from: [] }],
    microDollars: 0,
  }),
  // Each of the length and the letters that a real one has.
  "a key of a model": ended({
    status: "ok",
    kept: {
      record: `sk-ant-api03-${"aB3dE6gH9j".repeat(5)}`,
      sha256: SHA256,
    },
    microDollars: 0,
  }),
  "a key of a code host": ended({
    status: "ok",
    handed: [{ item: `ghp_${"aB3dE6".repeat(6)}`, from: [] }],
    microDollars: 0,
  }),
  "another key of a code host": ended({
    status: "ok",
    handed: [
      { item: "f1", about: "glpat" + "-aB3dE6gH9jK2mN5pQ8sT", from: [] },
    ],
    microDollars: 0,
  }),
  "a key of 32 hexadecimal digits": ended({
    status: "ok",
    handed: [{ item: "0123456789abcdef".repeat(2), from: [] }],
    microDollars: 0,
  }),
  "such a key in the name of a record": ended({
    status: "ok",
    kept: { record: `T1-${"0123456789abcdef".repeat(2)}`, sha256: SHA256 },
    microDollars: 0,
  }),
  "a key in parts": ended({
    status: "ok",
    handed: [
      { item: "f1", about: "token-a1b2c3d4e5f6-a1b2c3d4e5f6", from: [] },
    ],
    microDollars: 0,
  }),
  "a key in small letters": ended({
    status: "ok",
    left: [{ item: `sk-${"a3b6c9".repeat(5)}`, why: "unsure" }],
    microDollars: 0,
  }),
};

describe.skipIf(NO_POSTGRES)("what is not for the journal", () => {
  test.each(Object.entries(NOT_FOR_IT))(
    "ARCH-CORE-DATABASE: %s is refused, and is not in the error",
    async (_, entry) => {
      const { core } = await makeDatabase();
      const { journal } = await coreOn(core);
      const task = await journal.begin(WORK, PLAYED_TERMS);
      const refused = task.write([PLANNED, entry]);
      await expect(refused).rejects.toThrow(/^not for the journal: outcome\./);
      await expect(refused).rejects.not.toThrow(
        /pay|Docker|makefile|if \(a|sk-|ghp|glpat|0123|token/,
      );
      const [open] = await journal.open();
      expect(entriesOf(open).slice(1)).toEqual([]);
    },
  );

  test("ARCH-CORE-DATABASE: an outcome that is so big that nobody could read the journal in time is none", () => {
    const outcomeWith = (count: number): Outcome => ({
      status: "ok",
      microDollars: 0,
      handed: Array.from({ length: count }, (_, at) => ({
        item: `f${at}`,
        from: ["look.bugs/1"],
      })),
    });
    expect(OUTCOME.holds(outcomeWith(1_000))).toBe(true);
    expect(OUTCOME.holds(outcomeWith(100_000))).toBe(false);
  });

  test("ARCH-CORE-DATABASE: where the record is and its hash are for it", async () => {
    const { core } = await makeDatabase();
    const { journal } = await coreOn(core);
    const task = await journal.begin(WORK, PLAYED_TERMS);
    const entry = ended({
      status: "ok",
      kept: { record: "T1-look-bugs-1", sha256: SHA256 },
      handed: [
        {
          item: `f-${"0123456789abcdef".repeat(2)}`,
          about: "data-loss",
          from: ["look.bugs.2/1", "look.bugs-second/1"],
        },
      ],
      microDollars: 7,
    });
    await task.write([PLANNED, entry]);
    const [open] = await journal.open();
    expect(entriesOf(open).at(-1)).toEqual(entry);
  });
});

describe.skipIf(NO_POSTGRES)("one core at a time", () => {
  test("ARCH-CORE-DATABASE: a second core waits until the first is gone", async () => {
    const { core } = await makeDatabase();
    const first = await coreOn(core);
    await first.journal.begin(WORK, PLAYED_TERMS);
    let began = false;
    let waits = (): void => undefined;
    const waiting = new Promise<void>((resolve) => (waits = resolve));
    const second = coreOn(core, 20, 60_000, () => waits()).then((one) => {
      began = true;
      return one;
    });
    // On a busy computer it takes a while until it asks at all.
    await Promise.race([waiting, second]);
    // Fifteen tries of the second one.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(began).toBe(false);
    await first.shift.end();
    const { journal, waited } = await second;
    expect(waited).toEqual(["another core"]);
    expect((await journal.open()).map(({ name }) => name)).toEqual(["T1"]);
  });

  test.each([
    ["still leads", false],
    ["has ended", true],
  ])(
    "ARCH-CORE-DATABASE: one that was cut off and replaced writes nothing any more, and hears it while the newer one %s",
    async (_, ends) => {
      const { core } = await makeDatabase();
      const wire = await wireTo(core.reveal());
      const old = await coreOn(through(core, wire.port));
      const task = await old.journal.begin(WORK, PLAYED_TERMS);
      await task.write([PLANNED]);
      wire.cut();
      const newer = await coreOn(core);
      const late = task.write([ended({ status: "ok", microDollars: 9 })]);
      // Heard now, so that nobody takes it for a failure without a listener.
      const refused = late.catch((error: unknown) => error);
      if (ends) await newer.shift.end();
      wire.mend();
      expect(await refused).toBeInstanceOf(Replaced);
      expect(old.waited).not.toContain("another core");
      const { journal } = ends ? await coreOn(core) : newer;
      const [open] = await journal.open();
      expect(entriesOf(open).slice(1)).toEqual([PLANNED]);
    },
  );

  test("ARCH-CORE-DATABASE: one that lost the right to lead without a word writes nothing once another one leads", async () => {
    const { core } = await makeDatabase();
    const old = await coreOn(core);
    const task = await old.journal.begin(WORK, PLAYED_TERMS);
    await task.write([PLANNED]);
    await losesTheRight(old);
    const newer = await coreOn(core);
    const late = task.write([ended({ status: "ok", microDollars: 9 })]);
    await expect(late).rejects.toBeInstanceOf(Replaced);
    await expect(old.journal.begin(OTHER, PLAYED_TERMS)).rejects.toThrow(
      Replaced,
    );
    const [open, ...more] = await newer.journal.open();
    expect(entriesOf(open).slice(1)).toEqual([PLANNED]);
    expect(more).toEqual([]);
  });

  test("ARCH-CORE-DATABASE: one that was replaced learns it although it has nothing to write", async () => {
    const { core } = await makeDatabase();
    const wire = await wireTo(core.reveal());
    const old = await coreOn(through(core, wire.port));
    expect(old.shift.leads.aborted).toBe(false);
    wire.cut();
    await coreOn(core);
    expect(old.shift.leads.aborted).toBe(false);
    wire.mend();
    await expect.poll(() => old.shift.leads.aborted).toBe(true);
    expect(old.shift.leads.reason).toBeInstanceOf(Replaced);
  });

  test("ARCH-CORE-DATABASE: a shift that has ended does not begin again by itself, whatever still wants to write", async () => {
    const { core } = await makeDatabase();
    const { shift, journal } = await coreOn(core);
    const task = await journal.begin(WORK, PLAYED_TERMS);
    await shift.end();
    expect(shift.leads.aborted).toBe(true);
    await expect(task.write([PLANNED])).rejects.toThrow("the shift has ended");
    // Nobody keeps this one waiting.
    const next = await coreOn(core);
    expect(next.waited).toEqual([]);
    expect(entriesOf((await next.journal.open())[0])).toHaveLength(1);
  });

  test("ARCH-CORE-DATABASE: a core does not begin to lead in the middle of a write of the one before it", async () => {
    const { core } = await makeDatabase();
    const old = await coreOn(core);
    await losesTheRight(old);
    let began = false;
    let newer: Promise<Core> | undefined;
    await old.shift.do(async (database) => {
      newer = coreOn(core).then((one) => {
        began = true;
        return one;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(began).toBe(false);
      await database.ask(ADDS_A_TASK);
    });
    const { shift } = (await newer) ?? old;
    const seen = await shift.do((database) =>
      database.ask("select number from core.tasks"),
    );
    expect(seen).toEqual([{ number: 1 }]);
  });

  /** Puts back a backup from before the first task. All the numbers come again. */
  const RESTORED = `
    delete from core.entries;
    delete from core.tasks;
    delete from core.shifts;
    alter table core.tasks alter column number restart;
    alter table core.shifts alter column number restart`;

  test("ARCH-CORE-DATABASE: after a restore from a backup the same task and run have another tag", async () => {
    const { owner, core } = await makeDatabase();
    const first = await coreOn(core);
    const task = await first.journal.begin(WORK, PLAYED_TERMS);
    const tag = await task.write([PLANNED]);
    expect((await first.journal.open())[0]?.entries[1]?.tag).toBe(tag);
    await first.shift.end();
    await using(owner, (database) => database.run(RESTORED));
    const again = await (await coreOn(core)).journal.begin(OTHER, PLAYED_TERMS);
    expect(again.name).toBe(task.name);
    expect(await again.write([PLANNED])).not.toBe(tag);
  });

  test("ARCH-CORE-DATABASE: a core that goes on with a new connection has a new tag, and is the same core", async () => {
    const { core } = await makeDatabase();
    const wire = await wireTo(core.reveal());
    const { journal, waited } = await coreOn(through(core, wire.port));
    const task = await journal.begin(WORK, PLAYED_TERMS);
    const tag = await task.write([PLANNED]);
    wire.cut();
    await expect.poll(() => waited).toContain("the database");
    wire.mend();
    const later = await task.write([
      ended({ status: "ok", microDollars: undefined }),
    ]);
    expect(later).not.toBe(tag);
    const entries = (await journal.open())[0]?.entries ?? [];
    expect(entries.map((entry) => entry.tag)).toEqual([tag, tag, later]);
    expect(new Set(entries.map((entry) => entry.core)).size).toBe(1);
  });

  test("ARCH-CORE-DATABASE: nothing is added to a journal that has lost entries", async () => {
    const { owner, core } = await makeDatabase();
    const { journal } = await coreOn(core);
    const task = await journal.begin(WORK, PLAYED_TERMS);
    await task.write([PLANNED]);
    await using(owner, (database) =>
      database.ask("delete from core.entries where number = 2"),
    );
    await expect(
      task.write([ended({ status: "ok", microDollars: 1 })]),
    ).rejects.toThrow("the journal of T1 has lost entries");
  });

  test("ARCH-CORE-DATABASE: one that was cut off and not replaced goes on", async () => {
    const { core } = await makeDatabase();
    const wire = await wireTo(core.reveal());
    const { journal, waited } = await coreOn(through(core, wire.port));
    const task = await journal.begin(WORK, PLAYED_TERMS);
    wire.cut();
    const written = task.write([PLANNED]);
    const other = journal.begin(OTHER, PLAYED_TERMS);
    await expect.poll(() => waited).toEqual(["the database"]);
    wire.mend();
    await written;
    expect((await other).name).toBe("T2");
    const [open] = await journal.open();
    expect(entriesOf(open).slice(1)).toEqual([PLANNED]);
  });

  test("ARCH-CORE-DATABASE: when the answer is lost, nothing is written twice", async () => {
    const { core } = await makeDatabase();
    const wire = await wireTo(core.reveal());
    const { journal, waited } = await coreOn(through(core, wire.port));
    wire.loseTheNextAnswer();
    const task = await journal.begin(WORK, PLAYED_TERMS);
    wire.loseTheNextAnswer();
    await task.write([PLANNED]);
    await task.write([{ kind: "closed", end: "failed" }]);
    const kept = await using(core, (database) =>
      database.ask(
        "select task, number, entry ->> 'kind' as kind from core.entries order by task, number",
      ),
    );
    expect(kept).toEqual([
      { task: 1, number: 1, kind: "begun" },
      { task: 1, number: 2, kind: "planned" },
      { task: 1, number: 3, kind: "closed" },
    ]);
    // The operator hears of it, although it went on at once.
    expect(waited).toEqual(["the database"]);
  });

  test("ARCH-CORE-DATABASE: a full disk is asked again after a pause each time, and the operator hears why", async () => {
    const { core } = await makeDatabase();
    const { shift, gone, causes } = await coreOn(core, 200);
    let tries = 0;
    const asked = shift.do((database) => {
      tries += 1;
      return database.run(
        "do $$ begin raise exception 'full' using errcode = '53100'; end $$",
      );
    });
    const stopped = asked.catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    gone.abort();
    expect(await stopped).toHaveProperty("name", "AbortError");
    expect(tries).toBeGreaterThan(1);
    expect(tries).toBeLessThanOrEqual(6);
    expect(new Set(causes)).toEqual(new Set(["53100"]));
    expect(causes).toHaveLength(tries);
  });

  test("ARCH-CORE-DATABASE: while Postgres refuses for a while, a core that waits does not get the lead", async () => {
    const { core } = await makeDatabase();
    const first = await coreOn(core);
    let began = false;
    const second = coreOn(core, 1).then((one) => {
      began = true;
      return one;
    });
    let tries = 0;
    const servers = new Set<unknown>();
    await first.shift.do(async (database) => {
      tries += 1;
      const [row] = await database.ask("select pg_backend_pid() as own");
      servers.add(JSON.stringify(row));
      if (tries === 5) return;
      const code = tries % 2 === 0 ? "53100" : "25006";
      await database.run(
        `do $$ begin raise exception 'not now' using errcode = '${code}'; end $$`,
      );
    });
    expect(began).toBe(false);
    expect(first.causes).toEqual(["25006", "53100", "25006", "53100"]);
    expect(servers.size).toBe(1);
    await first.shift.end();
    await second;
  });

  test("ARCH-CORE-DATABASE: a server that goes on only reading is left for the one that took over", async () => {
    const { core } = await makeDatabase();
    const { shift } = await coreOn(core, 1);
    const servers = new Set<unknown>();
    await shift.do(async (database) => {
      const [row] = await database.ask("select pg_backend_pid() as own");
      servers.add(JSON.stringify(row));
      if (servers.size === 1) await database.run("set transaction read only");
      await database.ask(ADDS_A_TASK);
    });
    expect(servers.size).toBe(2);
  });

  test("ARCH-CORE-DATABASE: a write that waited too long for a lock is asked for again", async () => {
    const { owner, core } = await makeDatabase();
    const { shift, journal, causes } = await coreOn(core);
    await journal.begin(WORK, PLAYED_TERMS);
    let stalled = Promise.resolve();
    await using(owner, (database) =>
      database.whole(async () => {
        await database.run("lock table core.entries in exclusive mode");
        stalled = shift.do(async (own, { number }) => {
          if (causes.length === 0)
            await own.run("set local statement_timeout = 50");
          await own.ask(
            "insert into core.entries (task, number, entry, shift, form) values (1, 2, $1, $2, 1)",
            [PLANNED, number],
          );
        });
        // A refusal is seen below, after the lock is gone.
        stalled.catch(() => {});
        await expect.poll(() => causes).toContain("57014");
      }),
    );
    await stalled;
    const [open] = await journal.open();
    expect(entriesOf(open).slice(1)).toEqual([PLANNED]);
  });

  test("ARCH-CORE-DATABASE: a database that only reads for a while is waited for", async () => {
    const { core } = await makeDatabase();
    const { shift, causes } = await coreOn(core);
    let tries = 0;
    await shift.do(async (database) => {
      tries += 1;
      if (tries === 1) await database.run("set transaction read only");
      await database.ask(ADDS_A_TASK);
    });
    expect(tries).toBe(2);
    expect(causes).toEqual(["25006"]);
  });

  test("ARCH-CORE-DATABASE: when nobody is there, the operator hears the code and no address", async () => {
    const { core } = await makeDatabase();
    const wire = await wireTo(core.reveal());
    const { shift, journal, gone, causes } = await coreOn(
      through(core, wire.port),
    );
    wire.close();
    const asked = journal.begin(WORK, PLAYED_TERMS).catch(() => {});
    await expect.poll(() => causes).toContain("ECONNREFUSED");
    gone.abort();
    await asked;
    await shift.end();
    expect(causes.filter((cause) => cause?.includes("."))).toEqual([]);
  });

  test("ARCH-CORE-DATABASE: whoever waits can be stopped", async () => {
    const { core } = await makeDatabase();
    const wire = await wireTo(core.reveal());
    const { journal, gone, waited } = await coreOn(through(core, wire.port));
    wire.cut();
    const asked = journal.begin(WORK, PLAYED_TERMS);
    const stopped = asked.catch((error: unknown) => error);
    await expect.poll(() => waited).toEqual(["the database"]);
    gone.abort();
    expect(await stopped).toHaveProperty("name", "AbortError");
  });

  test("ARCH-CORE-DATABASE: a refusal that does not pass is said at once, without the password", async () => {
    const { core } = await makeDatabase();
    const url = new URL(core.reveal());
    url.pathname = "/not_there";
    const refused = coreOn(new Key(url.href));
    await expect(refused).rejects.toMatchObject({ code: "3D000" });
    await expect(refused).rejects.not.toThrow(url.password);
  });

  test.each(["the last one", "the longest free"] as const)(
    "ARCH-CORE-DATABASE: behind a pooler that shares connections, and gives out %s first, it does not start and says why",
    async (gives) => {
      const { core } = await makeDatabase();
      const { port } = await poolerTo(core.reveal(), { gives });
      const waited: string[] = [];
      const begun = beginShift({
        address: through(core, port),
        pauseMs: 20,
        signal: AbortSignal.timeout(10_000),
        hear: (what) => waited.push(what),
      });
      await expect(begun).rejects.toBeInstanceOf(NoSession);
      expect(waited).toEqual([]);
      // Nobody has led, and nothing keeps the next one away.
      const { journal } = await coreOn(core);
      expect(await journal.open()).toEqual([]);
    },
  );

  test.each<[string, Partial<Pool>]>([
    ["has one connection", { most: 1 }],
    ["has three connections", { most: 3 }],
    ["gives one for a statement alone", { onlyStatements: true }],
  ])(
    "ARCH-CORE-DATABASE: behind a pooler that %s it does not wait for ever, and says why",
    async (_, pool) => {
      const { core } = await makeDatabase();
      const { port } = await poolerTo(core.reveal(), {
        gives: "the last one",
        ...pool,
      });
      const waited: string[] = [];
      const begun = beginShift({
        address: through(core, port),
        pauseMs: 20,
        signal: AbortSignal.timeout(40_000),
        hear: (what) => waited.push(what),
      });
      await expect(begun).rejects.toBeInstanceOf(NoSession);
      await expect(begun).rejects.toThrow(/leads to a pooler/);
      expect(waited).toEqual([]);
    },
  );

  test("ARCH-CORE-DATABASE: a database that goes away while the core looks for a pooler is waited for, and no pooler is blamed", async () => {
    const { core } = await makeDatabase();
    const wire = await wireTo(core.reveal());
    const waited: string[] = [];
    let connections = 0;
    const address = through(core, wire.port);
    const looks = mustBeOurs(await connect(address), async () => {
      connections += 1;
      if (connections === 3) wire.cut();
      return connect(address);
    });
    await looks.catch((error: unknown) => waited.push(String(error)));
    expect(waited).toEqual(["Error: the database does not answer"]);
  });

  test("ARCH-CORE-DATABASE: behind a pooler that keeps a connection for a whole session it leads", async () => {
    const { core } = await makeDatabase();
    const { port } = await poolerTo(core.reveal(), {
      gives: "one for a session",
    });
    const { journal } = await coreOn(through(core, port));
    expect((await journal.begin(WORK, PLAYED_TERMS)).name).toBe("T1");
  });

  test("ARCH-CORE-DATABASE: an address that is none is not in the error", async () => {
    const refused = coreOn(new Key("postgres://vizzori:hunter2@:port"));
    await expect(refused).rejects.toThrow(
      "the address of the database cannot be read",
    );
  });
});
