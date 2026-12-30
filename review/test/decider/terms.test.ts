import { expect, test } from "vitest";
import { contentsOf } from "../../src/decider/review/contents.ts";
import { REVIEW } from "../../src/decider/review/flow.ts";
import { termsFor, type Chosen } from "../../src/decider/review/terms.ts";
import { next } from "../../src/flow/engine/engine.ts";
import { branchOf, type Entry } from "../../src/flow/journal.ts";
import { play } from "../../src/flow/play.ts";
import { drawGraph } from "../../src/flow/show/graph.ts";
import { ENTRY } from "../../src/journal/entries.ts";

const NAMES = ["bugs", "naming", "security", "tests"];
const chosen = (count: number): Chosen => ({
  reviewers: NAMES.slice(0, count).map((name) => ({ name })),
});

/** What is planned or refused as soon as the diff is collected. */
function afterCollecting(settings: Chosen): readonly Entry[] {
  const journal: Entry[] = [
    { kind: "begun", terms: { ...termsFor(settings), task: "T1" } },
  ];
  journal.push(...next(REVIEW, journal));
  const run = { step: "collect", item: undefined, number: 1 };
  const outcome = { status: "ok", microDollars: 0 } as const;
  return next(REVIEW, journal, { kind: "ended", run, outcome });
}

test.each([
  [1, 3_000_000],
  [2, 6_000_000],
  [3, 9_000_000],
  [4, 12_000_000],
])(
  "CORE-BUDGET: with the sums of the release all of %d reviewers start at once",
  (count, microDollars) => {
    const terms = termsFor(chosen(count));
    expect(terms).toMatchObject({
      // An hour of work. The two pauses between the tries are not in it.
      timeMs: 60 * 60_000,
      pausesMs: [10 * 60_000, 60 * 60_000],
      microDollars,
      microDollarsADay: 3 * microDollars,
    });
    expect(
      afterCollecting(chosen(count)).flatMap((entry) =>
        entry.kind === "planned" ? [branchOf(entry.run)] : [entry.kind],
      ),
    ).toEqual([
      "ended",
      ...NAMES.slice(0, count).map((name) => `look.${name}`),
    ]);
  },
);

test("CORE-BUDGET: the money of a task follows the limits of the reviewers that are on", () => {
  const limit = { microDollars: 3_000_001, timeMs: 1_000 };
  const terms = termsFor({
    reviewers: [{ name: "bugs", limit }, { name: "naming" }],
  });
  expect(terms.microDollars).toBe(5_000_001 + 2_500_001);
  expect(terms.limits["look.bugs"]).toEqual(limit);
});

test("CORE-BUDGET: a reviewer that can never start with a typed sum is named together with both sums", () => {
  const terms = { ...termsFor({ ...chosen(2), microDollars: 1_500_000 }) };
  const journal = play(
    REVIEW,
    [{ kind: "begun", terms: { ...terms, task: "T1" } }],
    { answer: () => ({ status: "ok", microDollars: 0 }) },
  );
  const money = { needs: 2_000_000, most: 1_000_000 };
  expect(contentsOf(journal).gaps).toEqual(
    expect.arrayContaining([
      { branch: "look.bugs", why: "no money", money },
      { branch: "look.naming", why: "no money", money },
    ]),
  );
  expect(drawGraph(journal)).toContain(
    "it may cost $2.00, and there is at most $1.00 for it",
  );
  expect(journal.filter((entry) => !ENTRY.holds(entry))).toEqual([]);
});
