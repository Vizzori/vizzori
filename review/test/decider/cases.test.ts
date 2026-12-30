import { expect, test } from "vitest";
import {
  CASES,
  PLAYED_PERSON,
  PLAYED_TERMS,
  playCase,
  standInFor,
  type CaseName,
} from "../../src/decider/review/cases.ts";
import { contentsOf } from "../../src/decider/review/contents.ts";
import { REVIEW, REVIEWERS } from "../../src/decider/review/flow.ts";
import { nameOf, type Entry, type Terms } from "../../src/flow/journal.ts";
import { play } from "../../src/flow/play.ts";
import { drawGraph } from "../../src/flow/show/graph.ts";
import { ENTRY } from "../../src/journal/entries.ts";

const runsIn = (journal: readonly Entry[]): string =>
  journal
    .flatMap((entry) => (entry.kind === "planned" ? [nameOf(entry.run)] : []))
    .join(" ");

const LOOKED = "collect/1 look.bugs/1 look.naming/1";
const VERIFIED = `${LOOKED} sort/1 verify.f1/1 select/1 message/1`;

/** What starts in each case, and what the message holds beside the runs of the reviewers. */
const EXPECTED: Readonly<Record<CaseName, readonly [string, object]>> = {
  "all-well": [VERIFIED, { end: "ok", shown: ["f1"], leftOut: [], gaps: [] }],
  "verifier-unsure": [
    VERIFIED,
    {
      end: "ok",
      shown: [],
      leftOut: [{ item: "f1", why: "unsure" }],
      named: [],
    },
  ],
  "security-unsure": [
    VERIFIED,
    {
      end: "ok",
      shown: [],
      leftOut: [{ item: "f1", why: "unsure" }],
      named: [{ kind: "security", why: "unsure" }],
    },
  ],
  "security-over-the-limit": [
    `${LOOKED} sort/1 verify.f1/1 verify.f2/1 verify.f3/1 verify.f4/1 verify.f5/1 verify.f6/1 select/1 message/1`,
    {
      end: "ok",
      shown: ["f1", "f2", "f3", "f4", "f5"],
      leftOut: [{ item: "f6", why: "over the limit" }],
      named: [{ kind: "security", why: "over the limit" }],
    },
  ],
  "security-outside-the-diff": [
    `${LOOKED} sort/1 select/1 message/1`,
    {
      end: "ok",
      shown: [],
      leftOut: [{ item: "f1", why: "outside the diff" }],
      named: [{ kind: "security", why: "outside the diff" }],
    },
  ],
  "sort-breaks-after-security": [
    `${LOOKED} sort/1 sort/2 message/1 sort/3 message/2 sort/4 message/3`,
    {
      end: "failed",
      shown: [],
      leftOut: [{ item: "f1", why: "not verified" }],
      named: [{ kind: "security", why: "not verified" }],
      gaps: [
        { branch: "sort", why: "broke" },
        { branch: "select", why: "a step before it failed" },
      ],
    },
  ],
  "file-missing": [
    VERIFIED,
    {
      end: "partial",
      leftOut: [{ item: "f1", why: "unsure" }],
      gaps: [{ branch: "verify.f1", why: "missing: file" }],
    },
  ],
  "previous-version-missing": [
    VERIFIED,
    {
      end: "partial",
      shown: ["f1"],
      gaps: [{ branch: "look.bugs", why: "missing: previous-version" }],
    },
  ],
  "whole-repository-needed": [
    `${LOOKED} sort/1 select/1 message/1`,
    {
      end: "partial",
      shown: [],
      gaps: [{ branch: "look.bugs", why: "missing: whole-repository" }],
    },
  ],
  "reviewer-silent": [
    `${LOOKED} look.naming/2 sort/1 verify.f1/1 select/1 message/1 look.naming/3 message/2 look.naming/4 message/3`,
    {
      end: "partial",
      shown: ["f1"],
      gaps: [{ branch: "look.naming", why: "broke" }],
      runs: { bugs: 1, naming: 4 },
      tries: { number: 3, of: 3, nextInMs: undefined },
    },
  ],
  "no-reviewer-answers": [
    `${LOOKED} look.bugs/2 look.naming/2 message/1 look.bugs/3 look.naming/3 message/2 look.bugs/4 look.naming/4 message/3`,
    {
      end: "failed",
      shown: [],
      gaps: [
        { branch: "look.bugs", why: "broke" },
        { branch: "look.naming", why: "broke" },
        { branch: "sort", why: "a step before it failed" },
        { branch: "select", why: "a step before it failed" },
      ],
    },
  ],
  "nobody-answers-for-a-while": [
    `${LOOKED} look.bugs/2 look.naming/2 message/1 look.bugs/3 look.naming/3 sort/1 verify.f1/1 select/1 message/2`,
    { end: "ok", shown: ["f1"], gaps: [], tries: { number: 2, of: 3 } },
  ],
  "price-not-known": [
    `${LOOKED} look.naming/2 sort/1 verify.f1/1 select/1 message/1 look.naming/3 sort/2 select/2 message/2`,
    { end: "ok", shown: ["f1"], gaps: [], tries: { number: 2, of: 3 } },
  ],
  "session-too-long": [
    VERIFIED,
    {
      end: "partial",
      shown: ["f1"],
      gaps: [{ branch: "look.bugs", why: "limit: session" }],
    },
  ],
  "money-ends": [
    `${LOOKED} sort/1 verify.f1/1 verify.f2/1 select/1 message/1`,
    {
      end: "partial",
      shown: ["f1", "f2"],
      leftOut: [{ item: "f3", why: "not verified" }],
      gaps: [{ branch: "verify.f3", why: "no money" }],
    },
  ],
  "newer-commit": [LOOKED, { end: "stopped", shown: [] }],
  "person-stops-after-security": [
    `${LOOKED} sort/1 message/1`,
    {
      end: "stopped",
      shown: [],
      named: [{ kind: "security", why: "not verified" }],
      gaps: [
        { branch: "sort", why: "stopped" },
        { branch: "select", why: "stopped" },
      ],
    },
  ],
};

test.each(Object.entries(EXPECTED))(
  "CORE-TRY: the case %s",
  (name, [runs, message]) => {
    const [, told] = Object.entries(CASES).find(([one]) => one === name) ?? [];
    if (told === undefined) throw new Error(`no case ${name}`);
    const played = playCase(told);
    expect(played.played).toBe(true);
    expect(runsIn(played.journal)).toBe(runs);
    expect(played.message).toMatchObject(message);
  },
);

test("CORE-TRY: a run is known by its name, also where each reading of the journal makes it anew", () => {
  const told = CASES["person-stops-after-security"];
  const whole = playCase(told).journal;
  const fresh = (entry: Entry): Entry =>
    entry.kind === "planned"
      ? {
          ...entry,
          get run() {
            return { ...entry.run };
          },
        }
      : entry;
  const stopped = whole.findIndex(({ kind }) => kind === "stopped");
  const begun = whole.slice(0, stopped + 1).map(fresh);
  const { answer } = standInFor(told);
  expect(contentsOf(play(REVIEW, begun, { answer })).gaps).toEqual(
    contentsOf(whole).gaps,
  );
});

test("CORE-TRY: before and after a change of a rule", () => {
  const steps = REVIEW.steps.map((step) =>
    step.id === "verify"
      ? {
          ...step,
          rules: [{ when: "unsure", do: ["repeat", "record"] } as const],
        }
      : step,
  );
  const told = CASES["verifier-unsure"];
  const before = playCase(told).journal;
  const after = playCase(told, { flow: { ...REVIEW, steps } }).journal;
  const runs = (journal: readonly Entry[]) =>
    journal.filter(({ kind }) => kind === "planned");
  expect(runs(after)).toHaveLength(runs(before).length + 1);
  expect(after).toContainEqual({
    kind: "planned",
    run: { step: "verify", item: "f1", number: 2 },
    from: ["verify.f1/1"],
    because: "unsure",
    limit: PLAYED_TERMS.limits["verify"],
  });
});

const missing = [{ when: "missing", do: ["repeat", "go-on"] }] as const;

test.each([
  ["confirmed", "unsure", { shown: ["f1"], leftOut: [] }],
  [
    "refuted",
    "confirmed",
    { shown: [], leftOut: [{ item: "f1", why: "refuted" }] },
  ],
  ["unsure", "confirmed", { shown: ["f1"], leftOut: [] }],
  ["unsure", "unsure", { shown: [], leftOut: [{ item: "f1", why: "unsure" }] }],
] as const)(
  "CORE-SECOND-OPINION: first %s, then %s: the first clear verdict counts",
  (first, second, message) => {
    const steps = REVIEW.steps.map((step) =>
      step.id === "verify" ? { ...step, rules: missing } : step,
    );
    const judged = { status: "ok", microDollars: 0 } as const;
    const told = {
      ends: {
        ...CASES["all-well"].ends,
        verify: [
          { ...judged, verdict: first, missing: ["file"] },
          { ...judged, verdict: second },
        ],
      },
    } as const;
    const played = playCase(told, { flow: { ...REVIEW, steps } });
    expect(runsIn(played.journal)).toContain("verify.f1/2");
    expect(played.message).toMatchObject(message);
  },
);

test("CORE-REVIEWER-SET: a review without reviewers does not say that all is well", () => {
  const terms = { ...PLAYED_TERMS, lists: { [REVIEWERS]: [] } };
  const { journal, message } = playCase(CASES["all-well"], { terms });
  expect(runsIn(journal)).toBe("collect/1 message/1");
  expect(message).toMatchObject({ end: "failed", shown: [], runs: {} });
  expect(message.gaps).toEqual([
    { branch: "look", why: "nobody is on" },
    { branch: "sort", why: "a step before it failed" },
    { branch: "select", why: "a step before it failed" },
  ]);
  expect(journal.filter((entry) => !ENTRY.holds(entry))).toEqual([]);
});

const { look: _look, ...withoutLook } = PLAYED_TERMS.limits;
const { verify: _verify, ...withoutVerify } = PLAYED_TERMS.limits;

test.each<[string, Partial<Terms>, string, string]>([
  ["no list of reviewers", { lists: {} }, "look", "list"],
  ["no limit for looking", { limits: withoutLook }, "look", "limit"],
  ["no limit for verifying", { limits: withoutVerify }, "verify", "limit"],
])(
  "CORE-TASK: settings with %s start nothing, and the message says so",
  (_, wrong, branch, what) => {
    const terms = { ...PLAYED_TERMS, ...wrong };
    const { journal, message } = playCase(CASES["all-well"], { terms });
    expect(runsIn(journal)).toBe("message/1");
    expect(message.end).toBe("failed");
    const why = `the settings have no ${what} for it`;
    expect(message.gaps).toContainEqual({ branch, why });
    expect(message.gaps).toContainEqual({
      branch: "collect",
      why: "another step cannot start",
    });
    expect(journal.filter((entry) => !ENTRY.holds(entry))).toEqual([]);

    // One that began before this was looked at first ends as well.
    const run = { step: "collect", item: undefined, number: 1 };
    const limit = { microDollars: 0, timeMs: 120_000 };
    const begun: readonly Entry[] = [
      { kind: "begun", terms },
      { kind: "planned", run, from: [], because: "flow", limit },
      { kind: "ended", run, outcome: { status: "ok", microDollars: 0 } },
    ];
    const later = play(REVIEW, begun, standInFor(CASES["all-well"]));
    expect(runsIn(later)).toBe("collect/1 message/1");
    expect(later.at(-1)).toEqual({ kind: "closed", end: "failed" });
  },
);

test("CORE-GRAPH: two reviewers report the same, and it is verified once and leads to both", () => {
  const same = (by: string) => ({
    status: "ok" as const,
    microDollars: 0,
    handed: [{ item: "f1", about: "correctness", from: [`look.${by}/1`] }],
  });
  const { journal } = playCase({
    ends: { "look.bugs": [same("bugs")], "look.naming": [same("naming")] },
  });
  const verified = journal.filter(
    (entry) => entry.kind === "planned" && entry.run.step === "verify",
  );
  expect(verified).toHaveLength(1);
  expect(drawGraph(journal)).toContain(
    "hands on f1, from look.bugs/1, look.naming/1",
  );
});

test("CORE-SECOND-OPINION: security is named also when another reviewer called the same finding something else", () => {
  const as = (by: string, about: string) => ({
    status: "ok" as const,
    microDollars: 0,
    handed: [{ item: "f1", about, from: [`look.${by}/1`] }],
  });
  const { message } = playCase({
    ends: {
      "look.bugs": [as("bugs", "correctness")],
      "look.naming": [as("naming", "security")],
      verify: [{ status: "ok", microDollars: 0, verdict: "unsure" }],
    },
  });
  expect(message.named).toEqual([{ kind: "security", why: "unsure" }]);
});

test("CORE-GRAPH: a finding over the limit of the message says so", () => {
  const items = ["f1", "f2", "f3", "f4", "f5", "f6"];
  const handed = items.map((item) => ({ item, from: ["look.bugs/1"] }));
  const { message } = playCase({
    ends: { "look.bugs": [{ status: "ok", microDollars: 0, handed }] },
  });
  expect(message.shown).toHaveLength(5);
  expect(message.leftOut).toEqual([{ item: "f6", why: "over the limit" }]);
});

test("CORE-GRAPH: the graph shows every run, why it is there, and what did not start", () => {
  const silent = playCase(CASES["reviewer-silent"]).journal;
  expect(drawGraph(silent))
    .toBe(`played, review 1: partial, try 3 of 3, $0.50 of $4.00
collect/1: ok
+- look.bugs/1: ok, $0.40 of $0.50
|  |  hands on f1
|  +- sort/1: ok
|     |  came in 1, repeats 0
|     |  hands on f1, from look.bugs/1
|     +- verify.f1/1: confirmed, $0.10 of $0.30
|        +- select/1: ok
|           |  shown 1, left out 0
|           |  hands on f1, from verify.f1/1
|           +- message/1: ok
|              +- message/2 because of another try: ok
|                 +- message/3 because of another try: ok
+- look.naming/1: failed, broke, $0.00 of $0.50
   |  broke -> repeat, place 1, by default
   +- look.naming/2 because of broke: failed, broke, $0.00 of $0.50
      |  broke -> fail, place 2, by default
      +- look.naming/3 because of another try: failed, broke, $0.00 of $0.50
         |  broke -> fail, place 2, by default
         +- look.naming/4 because of another try: failed, broke, $0.00 of $0.50
               broke -> fail, place 2, by default
`);
  const poor = playCase(CASES["money-ends"]).journal;
  expect(drawGraph(poor)).toContain("verify.f3: not started, no money");
});

test("CORE-GRAPH: who stopped it is an id in the journal, and has a name where somebody knows it", () => {
  const { journal, message } = playCase(CASES["person-stops-after-security"]);
  expect(message.stopped).toEqual({ by: "a person", person: PLAYED_PERSON });
  expect(drawGraph(journal)).toContain("stopped by a person,");
  const names = new Map([[PLAYED_PERSON, "Ann"]]);
  expect(drawGraph(journal, names)).toContain("stopped by Ann,");
});

test("CORE-TASK: between two tries the message says which try it was and when the next one comes", () => {
  const { journal } = playCase(CASES["nobody-answers-for-a-while"]);
  const written = journal.findIndex(
    (entry) => entry.kind === "planned" && entry.run.step === "message",
  );
  const then = journal.slice(0, written);
  expect(contentsOf(then)).toMatchObject({
    tries: { number: 1, of: 3, nextInMs: 600_000 },
    gaps: [
      { branch: "look.bugs", why: "broke" },
      { branch: "look.naming", why: "broke" },
      { branch: "sort", why: "a step before it failed" },
      { branch: "select", why: "a step before it failed" },
    ],
  });
  expect(drawGraph(then)).toContain("waits for try 2 of 3");
});

test("CORE-GRAPH: the graph is there while the task is under way", () => {
  const { journal } = playCase(CASES["all-well"]);
  const begun = journal.findIndex(({ kind }) => kind === "ended") + 3;
  expect(drawGraph(journal.slice(0, begun))).toBe(
    `played, review 1: under way, $1.00 of $4.00
collect/1: ok
+- look.bugs/1: under way, at most $0.50
+- look.naming/1: under way, at most $0.50
`,
  );
});
