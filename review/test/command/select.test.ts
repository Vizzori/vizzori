import { expect, test } from "vitest";
import {
  branchOf,
  deskWith,
  DIVISION,
  findings,
  recordNamedIn,
  verdict,
  type Desk,
} from "./command.ts";
import { about, oldPullRequest, replayDesk, same } from "./replay-desk.ts";

const at = (path: string, line: number, more: object = {}): object => ({
  ...DIVISION,
  path,
  from_line: line,
  to_line: line,
  problem: `Wrong at ${path}, line ${line}.`,
  ...more,
});

/** Two new files, and a second agent that confirms every one of these findings. */
function confirmed(...list: readonly object[]): Promise<Desk> {
  const lines = Array.from({ length: 12 }, (_, at) => `count(${at});\n`).join(
    "",
  );
  return deskWith(
    [findings(...list), ...list.map(() => verdict("confirmed"))],
    branchOf({}, { "a.ts": lines, "b.ts": lines }),
  );
}

/** The headings of the findings, in their order. */
const headingsIn = (out: string): readonly string[] =>
  out.match(/^\d+\. .*$/gm) ?? [];

test("REVIEW-BUDGET: of five confirmed findings, the three most severe are shown", async () => {
  const desk = await confirmed(
    at("a.ts", 1, { severity: "low" }),
    at("b.ts", 1),
    at("a.ts", 10, { severity: "medium" }),
    at("a.ts", 12),
    at("a.ts", 2, { severity: "medium" }),
  );

  const ended = await desk.review();

  expect(ended.code).toBe(0);
  expect(ended.out).toContain(
    [
      "3 findings, read 2 of 2 files.",
      "A second agent read the code and confirmed each of them.",
      "2 more were left out, because a review shows at most 3. They are in the record.",
    ].join("\n"),
  );
  expect(headingsIn(ended.out)).toEqual([
    "1. a.ts:12",
    "2. b.ts:1",
    "3. a.ts:2",
  ]);
  const place = (path: string, from: number): object => ({
    place: { path, from },
    alsoAt: [],
  });
  const { record } = recordNamedIn(ended);
  expect(record).toMatchObject({
    selection: {
      shown: [place("a.ts", 12), place("b.ts", 1), place("a.ts", 2)],
      leftOut: [place("a.ts", 10), place("a.ts", 1)],
    },
    findings: Array.from({ length: 5 }, () => ({
      verification: { kind: "confirmed" },
    })),
  });
});

test("REVIEW-BUDGET: findings of one kind about the same lines are one, and no word of them is lost", async () => {
  const desk = await confirmed(
    at("a.ts", 1, {
      severity: "low",
      problem: "The same in other words.",
      failure: "A cart of one that was taken back.",
      consequence: "The invoice cannot be sent.",
    }),
    at("a.ts", 1, { problem: "The first words." }),
    at("a.ts", 1, { severity: "medium", problem: "The first words." }),
    at("a.ts", 2),
    at("a.ts", 3),
  );

  const { out } = await desk.review();

  expect(out).toContain("3 findings, read 2 of 2 files.");
  expect(out).not.toContain("left out");
  expect(out).toContain(
    [
      "1. a.ts:1",
      "   correctness, severity high, confidence medium",
      "   The first words.",
      "   The same in other words.",
      `   Fails with: ${DIVISION.failure}`,
      "   A cart of one that was taken back.",
      `   What follows: ${DIVISION.consequence}`,
      "   The invoice cannot be sent.",
    ].join("\n"),
  );
});

test("ARCH-FINDING-IDENTITY: two defects at the end of two functions are two", async () => {
  const one = "function one() {\n  lock();\n}\n";
  const two = "function two() {\n  open();\n}\n";
  const desk = await deskWith(
    [
      findings(at("a.ts", 3), at("a.ts", 6)),
      verdict("confirmed"),
      verdict("confirmed"),
    ],
    branchOf({}, { "a.ts": one + two }),
  );

  const { out } = await desk.review();

  expect(headingsIn(out)).toEqual(["1. a.ts:3", "2. a.ts:6"]);
});

test("one finding too many", async () => {
  const desk = await confirmed(...[1, 2, 3, 4].map((line) => at("a.ts", line)));

  const { out } = await desk.review();

  expect(out).toContain(
    "1 more was left out, because a review shows at most 3. It is in the record.\n",
  );
});

const both = { ...DIVISION, from_line: 1 };
const others: readonly (readonly [string, object, object])[] = [
  ["another kind", DIVISION, { ...DIVISION, kind: "security" }],
  ["the other side of the change", DIVISION, { ...DIVISION, side: "old" }],
  ["another first line", DIVISION, both],
  ["another last line", both, { ...both, to_line: 1 }],
];
test.each(others)("%s makes it another finding", async (_name, one, other) => {
  const desk = await deskWith([
    findings(one, other),
    verdict("confirmed"),
    verdict("confirmed"),
  ]);

  const { out } = await desk.review();

  expect(headingsIn(out)).toHaveLength(2);
});

test("REVIEW-REPLAY: a bug the limit left out is a bug nobody was told of", async () => {
  const bug = about("apples", { severity: "low" });
  const others = [2, 3, 4].map((line) =>
    about("apples", { from_line: line, to_line: line }),
  );
  const desk = await replayDesk(
    [
      findings(bug, ...others),
      same("no"),
      same("no", "no"),
      same("no", "no", "no"),
    ],
    [oldPullRequest("apples", 5).entry],
  );

  const { out, err } = await desk.replay("--runs", "1").ended;

  expect(err).toContain("run 1 of 1: 3 findings, 1 left out, $");
  expect(out).toContain("apples: 1 of 1 runs, findings 3; 1 known bug\n");
  expect(out).toContain("bug 1, apples.ts:1: missed, in 0 of 1 run\n");
  expect(out).toContain(
    "The second agent looked at 4 proposed findings: 4 confirmed. The limit left out 1 of them.\n",
  );
});
