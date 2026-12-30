import { expect, test } from "vitest";
import { next, type Happened } from "../../src/flow/engine/engine.ts";
import { countedIn } from "../../src/flow/engine/money.ts";
import { handedBy, underWay } from "../../src/flow/engine/reading.ts";
import { drawGraph } from "../../src/flow/show/graph.ts";
import type { Flow, Rule } from "../../src/flow/flow.ts";
import {
  branchOf,
  nameOf,
  type Entry,
  type Outcome,
  type Terms,
} from "../../src/flow/journal.ts";
import { play, type Played } from "../../src/flow/play.ts";

const LIMIT = { microDollars: 100, timeMs: 1_000 };

/** One step that looks, with its parts and its rules, and one that tells about it. */
function looking(rules: readonly Rule[] = []): Flow {
  return {
    name: "small",
    version: 1,
    steps: [
      { id: "look", by: "agent", each: { list: "parts" }, judges: true, rules },
      { id: "tell", by: "publish", always: true },
    ],
  };
}

const terms = (parts: readonly string[], microDollars = 1_000): Terms => ({
  task: "T1",
  flow: { name: "small", version: 1 },
  microDollars,
  timeMs: 60_000,
  microDollarsADay: 1_000_000,
  pausesMs: [],
  askCostMs: 1_000,
  atOnce: 4,
  lists: { parts: parts.map((item) => ({ item, about: `kind of ${item}` })) },
  limits: { look: LIMIT, tell: { microDollars: 0, timeMs: 1_000 } },
});

const begun = (given: Terms): readonly Entry[] => [
  { kind: "begun", terms: given },
];

const ok = (more: object = {}): Outcome => ({
  status: "ok",
  microDollars: 10,
  ...more,
});
const failed = (cause: "broke" | "limit" | "refused"): Outcome => ({
  status: "failed",
  cause,
  microDollars: 10,
});

/** Leads a task in which each branch answers from its own list, and the last answer comes again. */
function played(
  flow: Flow,
  given: Terms,
  ends: Readonly<Record<string, readonly Outcome[]>> = {},
): readonly Entry[] {
  return play(flow, begun(given), {
    answer: ({ item = "", number }) =>
      ends[item]?.[number - 1] ?? ends[item]?.at(-1) ?? ok(),
  });
}

const runsIn = (journal: readonly Entry[]): readonly string[] =>
  journal.flatMap((entry) =>
    entry.kind === "planned" ? [nameOf(entry.run)] : [],
  );

const reactionsIn = (journal: readonly Entry[]): readonly string[] =>
  journal.flatMap((entry) =>
    entry.kind === "reacted"
      ? [`${nameOf(entry.run)} ${entry.when} ${entry.do} ${entry.rule}`]
      : [],
  );

const endIn = (journal: readonly Entry[]): string | undefined =>
  journal.flatMap((entry) => (entry.kind === "closed" ? [entry.end] : []))[0];

test("CORE-TASK: the equal parts of a step start together, up to the configured number", () => {
  const given = { ...terms(["a", "b", "c"]), atOnce: 2 };
  const first = next(looking(), begun(given));
  expect(runsIn(first)).toEqual(["look.a/1", "look.b/1"]);
});

test("CORE-TASK: one that fails does not stop the others", () => {
  const journal = played(looking(), terms(["a", "b", "c"]), {
    b: [failed("refused")],
  });
  expect(runsIn(journal)).toEqual([
    "look.a/1",
    "look.b/1",
    "look.c/1",
    "tell/1",
  ]);
  expect(endIn(journal)).toBe("partial");
});

test("CORE-TASK: what is always done is done also when every part failed", () => {
  const journal = played(looking(), terms(["a"]), { a: [failed("refused")] });
  expect(runsIn(journal)).toEqual(["look.a/1", "tell/1"]);
  expect(endIn(journal)).toBe("failed");
});

test("ARCH-CORE-MONEY: the fourth part starts when another one has cost less than its limit", () => {
  const flow = looking();
  const given = begun(terms(["a", "b", "c", "d"], 300));
  const journal = [...given, ...next(flow, given)];
  expect(runsIn(journal)).toEqual(["look.a/1", "look.b/1", "look.c/1"]);

  const ended = (microDollars: number) =>
    next(flow, journal, {
      kind: "ended",
      run: { step: "look", item: "a", number: 1 },
      outcome: { status: "ok", microDollars },
    });
  expect(runsIn(ended(100))).toEqual([]);
  expect(runsIn(ended(0))).toEqual(["look.d/1"]);
});

test("ARCH-CORE-MONEY: what still does not fit when nothing is under way does not start", () => {
  const all = { status: "ok", microDollars: 100 } as const;
  const journal = played(looking(), terms(["a", "b"], 199), { a: [all] });
  expect(runsIn(journal)).toEqual(["look.a/1", "tell/1"]);
  expect(journal).toContainEqual({
    kind: "not started",
    step: "look",
    item: "b",
    from: [],
    why: "no money",
  });
});

test("ARCH-CORE-MONEY: a price nobody knows counts as the whole limit", () => {
  const unknown = { status: "ok", microDollars: undefined } as const;
  const parts = terms(["a", "b"], 199);
  expect(runsIn(played(looking(), parts, { a: [unknown] }))).not.toContain(
    "look.b/1",
  );
  expect(runsIn(played(looking(), parts, { a: [ok()] }))).toContain("look.b/1");
});

test("ARCH-CORE-MONEY: the whole limit of a run that nobody could stop counts as spent", () => {
  const lost: Outcome = {
    status: "cancelled",
    stop: "not confirmed",
    microDollars: undefined,
  };
  const left = (all: number) =>
    runsIn(
      played(
        looking(),
        { ...terms(["a", "b"], all), atOnce: 1 },
        { a: [lost] },
      ),
    );
  expect(left(199)).toEqual(["look.a/1", "tell/1"]);
  expect(left(200)).toEqual(["look.a/1", "look.b/1", "tell/1"]);
});

test("CORE-BUDGET: a step cannot use what a later one keeps", () => {
  const [look, tell] = looking().steps;
  if (!look || !tell) throw new Error("two steps");
  const check = { id: "check", by: "agent", keep: 3 } as const;
  const flow = { ...looking(), steps: [look, check, tell] };
  const small = terms(["a", "b", "c"], 300);
  const given = { ...small, limits: { ...small.limits, check: LIMIT } };
  const all = { status: "ok", microDollars: 100 } as const;
  const journal = played(flow, given, { a: [all], b: [all] });
  // The money is enough for three limits, and one of them is for what checks.
  expect(runsIn(journal)).toEqual([
    "look.a/1",
    "look.b/1",
    "check/1",
    "tell/1",
  ]);
});

test("ARCH-CORE-MONEY: nothing starts without a limit, and the task ends", () => {
  const given = { ...terms(["a"]), limits: { tell: LIMIT } };
  const journal = played(looking(), given);
  expect(runsIn(journal)).toEqual(["tell/1"]);
  expect(journal).toContainEqual({
    kind: "not started",
    step: "look",
    item: undefined,
    from: [],
    why: "the settings have no limit for it",
  });
  expect(endIn(journal)).toBe("failed");
});

test("ARCH-CORE-MONEY: without a limit for what is always done, the task ends all the same", () => {
  const given = { ...terms(["a"]), limits: { look: LIMIT } };
  const journal = played(looking(), given);
  expect(runsIn(journal)).toEqual([]);
  expect(endIn(journal)).toBe("failed");
});

test("ARCH-CORE-ENGINE: a list that the terms do not have ends the task, and what is always done is done", () => {
  const journal = played(looking(), { ...terms(["a"]), lists: {} });
  expect(runsIn(journal)).toEqual(["tell/1"]);
  expect(endIn(journal)).toBe("failed");
});

test("CORE-TASK: with nobody to look, the task did not end well, and what is always done is done", () => {
  const journal = played(looking(), terms([]));
  expect(runsIn(journal)).toEqual(["tell/1"]);
  expect(endIn(journal)).toBe("failed");
});

test("CORE-TASK: with nothing found there is nothing to check, and that is well", () => {
  const [look, tell] = looking().steps;
  if (!look || !tell) throw new Error("two steps");
  const check = { id: "check", by: "agent", each: { step: "look" } } as const;
  const flow = { ...looking(), steps: [look, check, tell] };
  const given = terms(["a"]);
  const limits = { ...given.limits, check: LIMIT };
  const journal = played(flow, { ...given, limits });
  expect(runsIn(journal)).toEqual(["look.a/1", "tell/1"]);
  expect(endIn(journal)).toBe("ok");
});

test("ARCH-CORE-ENGINE: the place in a list only moves forward", () => {
  const rules = [{ when: "broke", do: ["repeat", "repeat", "fail"] }] as const;
  const journal = played(looking(rules), terms(["a"]), {
    a: [failed("broke")],
  });
  expect(reactionsIn(journal)).toEqual([
    "look.a/1 broke repeat flow",
    "look.a/2 broke repeat flow",
    "look.a/3 broke fail flow",
  ]);
});

test("ARCH-CORE-ENGINE: another trouble in between does not begin a list anew", () => {
  const rules = [{ when: "limit", do: ["repeat", "go-on"] }] as const;
  const journal = played(looking(rules), terms(["a"]), {
    a: [failed("broke"), failed("limit"), failed("broke")],
  });
  expect(reactionsIn(journal)).toEqual([
    "look.a/1 broke repeat default",
    "look.a/2 limit repeat flow",
    "look.a/3 broke fail default",
  ]);
});

test("ARCH-CORE-ENGINE: a rule about one kind goes before the one about all others", () => {
  const rules = [
    { when: "unsure", do: ["record"] },
    { when: "unsure", about: ["kind of b"], do: ["repeat", "record"] },
  ] as const;
  const journal = played(looking(rules), terms(["a", "b"]), {
    a: [ok({ verdict: "unsure" })],
    b: [ok({ verdict: "unsure" })],
  });
  expect(runsIn(journal)).toEqual([
    "look.a/1",
    "look.b/1",
    "look.b/2",
    "tell/1",
  ]);
});

test("ARCH-CORE-ENGINE: of one answer, how it ended comes first, then what was missing, then the verdict", () => {
  const answer = {
    status: "partial",
    cause: "limit",
    microDollars: 10,
    missing: ["file", "file", "intent"],
    verdict: "unsure",
  } as const;
  const journal = played(looking(), terms(["a"]), { a: [answer] });
  expect(reactionsIn(journal)).toEqual([
    "look.a/1 limit go-on default",
    "look.a/1 missing go-on default",
    "look.a/1 missing go-on default",
    "look.a/1 unsure record default",
  ]);
});

test("ARCH-CORE-ANSWER: a verdict counts only from a step that judges", () => {
  const [look, tell] = looking().steps;
  if (!look || !tell) throw new Error("two steps");
  const flow = { ...looking(), steps: [{ ...look, judges: false }, tell] };
  const journal = played(flow, terms(["a"]), {
    a: [ok({ verdict: "unsure" })],
  });
  expect(reactionsIn(journal)).toEqual([]);
});

test("ARCH-CORE-JOURNAL: a late answer is refused, and the journal says so", () => {
  const flow = looking();
  const run = { step: "look", item: "a", number: 1 };
  const journal = [...begun(terms(["a"]))];
  journal.push(...next(flow, journal));
  const lost = { status: "lost", microDollars: undefined } as const;
  journal.push(...next(flow, journal, { kind: "ended", run, outcome: lost }));
  expect(underWay(journal)).toEqual([{ ...run, number: 2 }]);
  expect(journal.at(-1)).toMatchObject({
    from: ["look.a/1"],
    because: "restart",
  });

  const late = { kind: "late", run } as const;
  expect(next(flow, journal, late)).toEqual([{ kind: "too late", run }]);
  journal.push({ kind: "too late", run });
  expect(next(flow, journal, late)).toEqual([]);
});

test.each<[string, readonly Rule[]]>([
  ["nobody wrote a rule", []],
  ["a rule repeats", [{ when: "broke", do: ["repeat", "repeat", "fail"] }]],
])(
  "ARCH-CORE-RESTART: a run that was lost three times in a row has failed, also when %s",
  (_, rules) => {
    const lost = { status: "lost", microDollars: 0 } as const;
    const journal = played(looking(rules), terms(["a"]), { a: [lost] });
    expect(runsIn(journal)).toEqual([
      "look.a/1",
      "look.a/2",
      "look.a/3",
      "tell/1",
    ]);
    expect(endIn(journal)).toBe("failed");
  },
);

test("ARCH-CORE-JOURNAL: the same end, said twice, is heard once", () => {
  const flow = looking();
  const given = begun(terms(["a", "b"]));
  const journal = [...given, ...next(flow, given)];
  const run = { step: "look", item: "a", number: 1 };
  const ended = { kind: "ended", run, outcome: ok() } as const;
  journal.push(...next(flow, journal, ended));
  expect(next(flow, journal, ended)).toEqual([]);
});

test("CORE-TASK: what an earlier run brought stays when the next one is cancelled", () => {
  const [look, tell] = looking([
    { when: "limit", do: ["repeat", "go-on"] },
  ]).steps;
  if (!look || !tell) throw new Error("two steps");
  const check = { id: "check", by: "tool" } as const;
  const flow = { ...looking(), steps: [look, check, tell] };
  const given = terms(["a"]);
  const half = { status: "partial", cause: "limit", microDollars: 10 } as const;
  const journal = played(
    flow,
    { ...given, limits: { ...given.limits, check: LIMIT } },
    { a: [half, { status: "cancelled", microDollars: 10 }] },
  );
  expect(runsIn(journal)).toContain("check/1");
  expect(endIn(journal)).toBe("partial");
});

const NO_ANSWER = {
  status: "failed",
  cause: "broke",
  microDollars: 0,
} as const;

/** Looks, then counts, then checks what was found, and tells about it. */
const COUNTING: Flow = {
  name: "counting",
  version: 1,
  steps: [
    { id: "look", by: "agent", each: { list: "parts" } },
    { id: "count", by: "tool" },
    { id: "check", by: "agent", each: { step: "count" } },
    { id: "tell", by: "publish", always: true },
  ],
};

/** Each branch answers from its own list; by itself each part finds one thing. */
function counting(
  ends: Readonly<Record<string, readonly Outcome[]>>,
  more: Partial<Terms> = {},
  cost?: Played["cost"],
): readonly Entry[] {
  const given: Terms = {
    ...terms(["a", "b"], 2_000),
    pausesMs: [600_000, 3_600_000],
    limits: { look: LIMIT, count: FREE, check: LIMIT, tell: FREE },
    ...more,
  };
  return play(COUNTING, begun(given), {
    ...(cost ? { cost } : {}),
    answer: (run, journal) => {
      const name = branchOf(run);
      const own = ends[name]?.[run.number - 1] ?? ends[name]?.at(-1);
      if (own) return own;
      if (run.step === "look")
        return ok({
          handed: [{ item: `of-${run.item}`, from: [nameOf(run)] }],
        });
      return run.step === "count"
        ? ok({ microDollars: 0, handed: handedBy("look", journal) })
        : ok({ microDollars: 0 });
    },
  });
}

const FREE = { microDollars: 0, timeMs: 1_000 };

const kindsIn = (journal: readonly Entry[]): readonly string[] =>
  journal.flatMap((entry) => {
    if (entry.kind === "planned") return [nameOf(entry.run)];
    if (entry.kind === "waits") return [`waits ${entry.pauseMs}`];
    return entry.kind === "closed" ? [entry.end] : [];
  });

test("CORE-TASK: when nobody answered, all of it is tried again after ten minutes and after an hour, and then it has failed", () => {
  const journal = counting({ "look.a": [NO_ANSWER], "look.b": [NO_ANSWER] });
  expect(kindsIn(journal)).toEqual([
    "look.a/1",
    "look.b/1",
    "look.a/2",
    "look.b/2",
    "waits 600000",
    "tell/1",
    "look.a/3",
    "look.b/3",
    "waits 3600000",
    "tell/2",
    "look.a/4",
    "look.b/4",
    "tell/3",
    "failed",
  ]);
});

test("ARCH-CORE-RESTART: a run that was lost three times in a row may start again in the next try, and is counted anew", () => {
  const lost = { status: "lost", microDollars: 0 } as const;
  const journal = counting({ "look.b": [lost, lost, lost, lost, ok()] });
  expect(
    kindsIn(journal).filter((one) => !/look\.a|count|check/.test(one)),
  ).toEqual([
    "look.b/1",
    "look.b/2",
    "look.b/3",
    "waits 600000",
    "tell/1",
    "look.b/4",
    "look.b/5",
    "tell/2",
    "ok",
  ]);
});

test("ARCH-CORE-RESTART: losses of earlier tries do not keep a run from the last one", () => {
  const lost = { status: "lost", microDollars: 0 } as const;
  const silent = NO_ANSWER;
  const journal = counting({
    "look.b": [
      ...[lost, lost, silent, silent],
      ...[lost, silent],
      ...[lost, lost, ok()],
    ],
  });
  expect(kindsIn(journal).filter((one) => /look\.b|waits/.test(one))).toEqual([
    ...["look.b/1", "look.b/2", "look.b/3", "look.b/4", "waits 600000"],
    ...["look.b/5", "look.b/6", "waits 3600000"],
    ...["look.b/7", "look.b/8", "look.b/9"],
  ]);
  expect(endIn(journal)).toBe("ok");
});

test("ARCH-CORE-ENGINE: after three losses the place in the list does not go back in the next try", () => {
  const lost = { status: "lost", microDollars: 0 } as const;
  const journal = counting({ "look.b": [lost, lost, lost, NO_ANSWER, ok()] });
  expect(reactionsIn(journal)).toEqual([
    "look.b/3 broke fail default",
    "look.b/4 broke fail default",
  ]);
  expect(endIn(journal)).toBe("ok");
});

const RESTARTED = {
  status: "lost",
  by: "a restart",
  microDollars: 0,
} as const;
const THREE_RESTARTS = [RESTARTED, RESTARTED, RESTARTED];

test.each<[string, string, Readonly<Record<string, readonly Outcome[]>>]>([
  [
    "after another loss in the same try",
    "look.b",
    {
      "look.b": [
        { status: "lost", microDollars: 0 },
        NO_ANSWER,
        ...THREE_RESTARTS,
        ok(),
      ],
      tell: [NO_ANSWER, NO_ANSWER, ok()],
    },
  ],
  [
    "a program that has new work in the next try",
    "count",
    {
      "look.b": [NO_ANSWER, NO_ANSWER, ok()],
      count: [...THREE_RESTARTS, ok({ microDollars: 0 })],
    },
  ],
  [
    "what is always done",
    "tell",
    {
      "look.b": [NO_ANSWER, NO_ANSWER, ok()],
      tell: [...THREE_RESTARTS, ok({ microDollars: 0 })],
    },
  ],
])(
  "ARCH-CORE-RESTART: three restarts in a row are final for a run: %s",
  (_, branch, ends) => {
    const journal = counting(ends);
    expect(journal.some(({ kind }) => kind === "another try")).toBe(true);
    const runs = runsIn(journal).filter((run) => run.startsWith(branch));
    expect(runs.at(-1)).toBe(`${branch}/${(ends[branch]?.length ?? 0) - 1}`);
    expect(endIn(journal)).toMatch(/partial|failed/);
  },
);

test("CORE-TASK: a pause that somebody asked for is not answered with a repeat at once, but with another try", () => {
  const paused = { status: "failed", cause: "pause", microDollars: 0 } as const;
  const journal = counting({ "look.b": [paused, ok()] });
  expect(kindsIn(journal)).toEqual([
    "look.a/1",
    "look.b/1",
    "count/1",
    "check.of-a/1",
    "waits 600000",
    "tell/1",
    "look.b/2",
    // What came of it is new for the program behind it.
    "count/2",
    "tell/2",
    "ok",
  ]);
});

/** Nobody can say yet what it cost. */
const UNANSWERED = {
  status: "failed",
  cause: "broke",
  microDollars: undefined,
} as const;
const BOTH_AWAY = {
  "look.a": [UNANSWERED, ok({ microDollars: 90 })],
  "look.b": [UNANSWERED, ok({ microDollars: 90 })],
};

test("ARCH-CORE-MONEY: the money of runs whose cost is not known is held, and pays for the next try when it comes back", () => {
  const journal = counting(BOTH_AWAY, { microDollars: 280 }, () => 40);
  expect(kindsIn(journal).filter((one) => !/count|check/.test(one))).toEqual([
    "look.a/1",
    "look.b/1",
    "waits 600000",
    "tell/1",
    "look.a/2",
    "look.b/2",
    "tell/2",
    "ok",
  ]);
  expect(journal).toContainEqual({
    kind: "not started",
    step: "look",
    item: "a",
    from: ["look.a/1"],
    why: "failed runs hold its money",
  });
  expect(countedIn(journal, "look")).toBe(40 + 40 + 90 + 90);
});

test("ARCH-CORE-MONEY: the next try waits for what the failed runs cost, also when its pause is over", () => {
  const whole = counting(BOTH_AWAY, { microDollars: 280 }, () => 40);
  const journal = whole.slice(
    0,
    whole.findIndex(({ kind }) => kind === "priced"),
  );
  const hear = (happened: Happened): readonly string[] => {
    const more = next(COUNTING, journal, happened);
    journal.push(...more);
    return more.map(({ kind }) => kind);
  };
  const priced = (item: string): Happened => ({
    kind: "priced",
    run: { step: "look", item, number: 1 },
    microDollars: 0,
  });
  expect(drawGraph(journal)).toContain("of it held");
  expect(hear({ kind: "due" })).toEqual([]);
  expect(hear(priced("a"))).toEqual(["priced"]);
  expect(hear(priced("a"))).toEqual([]);
  expect(hear({ kind: "due" })).toEqual([]);
  expect(hear(priced("b"))).toEqual(["priced"]);
  expect(hear({ kind: "due" })).toEqual(["another try", "planned", "planned"]);
  expect(drawGraph(journal)).not.toContain("held");
});

test("ARCH-CORE-MONEY: what a run cost is heard also after the task has closed, and nothing else is", () => {
  const journal = [...counting({ "look.b": [UNANSWERED, ok()] })];
  expect(journal.at(-1)).toEqual({ kind: "closed", end: "ok" });
  expect(countedIn(journal, "look")).toBe(10 + 100 + 10);
  const run = { step: "look", item: "b", number: 1 };
  const priced = { kind: "priced", run, microDollars: 20 } as const;
  expect(next(COUNTING, journal, priced)).toEqual([priced]);
  journal.push(priced);
  expect(countedIn(journal, "look")).toBe(10 + 20 + 10);
  const stopped = { by: "a newer task" } as const;
  for (const happened of [
    priced,
    { kind: "due" },
    { kind: "out of time" },
    { kind: "stop", stopped },
    { kind: "late", run },
  ] as const)
    expect(next(COUNTING, journal, happened)).toEqual([]);
});

test("ARCH-CORE-MONEY: when nobody can ever say what the failed runs cost, the task fails for a reason that can pass", () => {
  const journal = counting(BOTH_AWAY, { microDollars: 280 });
  expect(runsIn(journal).filter((run) => run.startsWith("look"))).toEqual([
    "look.a/1",
    "look.b/1",
  ]);
  expect(journal.filter(({ kind }) => kind === "waits")).toHaveLength(2);
  expect(journal.at(-1)).toEqual({
    kind: "closed",
    end: "failed",
    cause: "can pass",
  });
});

test("CORE-TASK: money that was really spent does not come back, so the task fails at once and for good", () => {
  const journal = counting(
    { "look.a": [ok({ microDollars: 100 })] },
    {
      microDollars: 199,
    },
  );
  expect(journal.at(-1)).toEqual({ kind: "closed", end: "partial" });
});

test("CORE-TASK: what finished in an earlier try is not done again, and programs count what is new", () => {
  const journal = counting({
    "look.b": [
      NO_ANSWER,
      NO_ANSWER,
      ok({ handed: [{ item: "of-b", from: ["look.b/3"] }] }),
    ],
  });
  expect(kindsIn(journal)).toEqual([
    "look.a/1",
    "look.b/1",
    "look.b/2",
    "count/1",
    "check.of-a/1",
    "waits 600000",
    "tell/1",
    "look.b/3",
    "count/2",
    "check.of-b/1",
    "tell/2",
    "ok",
  ]);
  // Counted once more, and not twice.
  expect(handedBy("count", journal).map(({ item }) => item)).toEqual([
    "of-a",
    "of-b",
  ]);
});

test("ARCH-CORE-JOURNAL: a program that runs again gets what stands before it now, and what it said before is handed to nobody", () => {
  const journal = counting({ "look.b": [NO_ANSWER, NO_ANSWER, ok()] });
  const from = Object.fromEntries(
    journal.flatMap((entry) =>
      entry.kind === "planned" ? [[nameOf(entry.run), entry.from]] : [],
    ),
  );
  expect(from).toMatchObject({
    "count/1": ["look.a/1"],
    "tell/1": ["check.of-a/1"],
    // The work of an agent is the same as before, so it follows its own last run.
    "look.b/3": ["look.b/2"],
    "count/2": ["look.a/1", "look.b/3"],
    "tell/2": ["check.of-a/1"],
  });
  const more = counting({
    "look.b": [
      NO_ANSWER,
      NO_ANSWER,
      ok({ handed: [{ item: "of-b", from: ["look.b/3"] }] }),
    ],
  });
  expect(more).toContainEqual(
    expect.objectContaining({
      run: { step: "check", item: "of-b", number: 1 },
      from: ["count/2"],
    }),
  );
});

test("CORE-TASK: a program that has nothing new does not run again", () => {
  const journal = counting({ "check.of-a": [NO_ANSWER, NO_ANSWER, ok()] });
  expect(kindsIn(journal)).toEqual([
    "look.a/1",
    "look.b/1",
    "count/1",
    "check.of-a/1",
    "check.of-b/1",
    "check.of-a/2",
    "waits 600000",
    "tell/1",
    "check.of-a/3",
    "tell/2",
    "ok",
  ]);
});

test("CORE-TASK: a program that fails in a later try does not take away what it said before", () => {
  const { microDollars } = NO_ANSWER;
  const one = ok({ microDollars, handed: [{ item: "of-a", from: [] }] });
  const journal = counting({
    "look.b": [NO_ANSWER, NO_ANSWER, ok()],
    count: [one, NO_ANSWER],
  });
  expect(handedBy("count", journal).map(({ item }) => item)).toEqual(["of-a"]);
  expect(endIn(journal)).toBe("partial");
});

test("CORE-TASK: what tells about it is tried again as well, when only that failed", () => {
  const journal = counting({ tell: [NO_ANSWER, NO_ANSWER, ok()] });
  expect(kindsIn(journal).slice(-5)).toEqual([
    "tell/1",
    "tell/2",
    "waits 600000",
    "tell/3",
    "ok",
  ]);
});

test.each<
  [string, Readonly<Record<string, readonly Outcome[]>>, Partial<Terms>]
>([
  ["it was refused", { "look.a": [failed("refused")] }, {}],
  ["it reached its limit", { "look.a": [failed("limit")] }, {}],
  [
    "restarts interrupted it three times in a row",
    { "look.a": [{ status: "lost", by: "a restart", microDollars: 0 }] },
    {},
  ],
  [
    "nobody knows whether it still works",
    {
      "look.a": [
        { status: "cancelled", stop: "not confirmed", microDollars: 0 },
      ],
    },
    {},
  ],
  ["there is no money for it", {}, { microDollars: 99 }],
  ["the settings name nobody", {}, { lists: { parts: [] } }],
])("CORE-TASK: there is one try when %s", (_, ends, more) => {
  const journal = counting(ends, more);
  expect(journal.filter(({ kind }) => kind === "waits")).toEqual([]);
  expect(endIn(journal)).toMatch(/partial|failed/);
});

test("ARCH-CORE-MONEY: when the time of a task is used up no agent starts, and the programs tell what there is", () => {
  const given = {
    ...terms(["a", "b"], 2_000),
    atOnce: 1,
    pausesMs: [1],
    limits: { look: LIMIT, count: FREE, check: LIMIT, tell: FREE },
  };
  const journal = [...begun(given)];
  const hear = (happened?: Happened): void => {
    journal.push(...next(COUNTING, journal, happened));
  };
  const ends = (step: string, item: string | undefined, outcome: Outcome) =>
    hear({ kind: "ended", run: { step, item, number: 1 }, outcome });
  hear();
  ends("look", "a", ok({ handed: [{ item: "one", from: [] }] }));
  hear({ kind: "out of time" });
  hear({ kind: "out of time" });
  ends("look", "b", {
    status: "failed",
    cause: "limit",
    about: "task-time",
    microDollars: 0,
  });
  ends("count", undefined, ok({ handed: [{ item: "one", from: [] }] }));
  ends("tell", undefined, NO_ANSWER);
  expect(kindsIn(journal)).toEqual([
    "look.a/1",
    "look.b/1",
    "count/1",
    "tell/1",
    "tell/2",
  ]);
  expect(journal).toContainEqual({
    kind: "not started",
    step: "check",
    item: undefined,
    from: ["count/1"],
    why: "no time",
  });
});

test("CORE-STOP: a person who stops a task before its next try hears about it, and nothing else starts", () => {
  const waiting = counting({ "look.a": [NO_ANSWER] });
  const at = waiting.findIndex(({ kind }) => kind === "another try");
  const journal = [...waiting.slice(0, at)];
  const stopped = { by: "a person", person: "p-1" } as const;
  journal.push(...next(COUNTING, journal, { kind: "stop", stopped }));
  expect(journal.at(-1)).toMatchObject({
    run: { step: "tell", number: 2 },
    because: "stopped",
  });
  expect(next(COUNTING, journal, { kind: "due" })).toEqual([]);
  const run = { step: "tell", item: undefined, number: 2 };
  journal.push(
    ...next(COUNTING, journal, { kind: "ended", run, outcome: ok() }),
  );
  expect(endIn(journal)).toBe("stopped");
});

test("CORE-STOP: after a stop nothing starts but what is always done", () => {
  const flow = looking();
  const given = begun({ ...terms(["a", "b"]), atOnce: 1 });
  const journal = [...given, ...next(flow, given)];
  const stopped = { by: "a person", person: "p-1" } as const;
  journal.push(...next(flow, journal, { kind: "stop", stopped }));
  journal.push(
    ...next(flow, journal, {
      kind: "ended",
      run: { step: "look", item: "a", number: 1 },
      outcome: { status: "cancelled", microDollars: 5 },
    }),
  );
  expect(runsIn(journal)).toEqual(["look.a/1", "tell/1"]);
  expect(journal).toContainEqual(
    expect.objectContaining({ kind: "not started", item: "b", why: "stopped" }),
  );
});
