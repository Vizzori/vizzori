import { expect, test } from "vitest";
import { HOSTS } from "../host/dialects.ts";
import { pullRequestDesk } from "../host/pull-request-desk.ts";
import { branchOf, DIVISION, findings, verdict } from "./command.ts";
import { listedIn } from "./message.ts";

const YES = verdict("confirmed");
const found = [findings(DIVISION), YES];

/** The number, the place and the problem of each finding, or since when it is known. */
const listed = (message: string): readonly string[] =>
  listedIn(message).map(({ number, line, box }) => {
    const [place = "", problem = ""] = box.split("\n");
    const [since] = / first shown for .*/.exec(line) ?? [];
    return `${number}. ${place} | ${(since ?? problem).trim()}`;
  });

/** What stands for a finding that the last review did not find. */
const missedIn = (message: string): readonly string[] =>
  message
    .split("\n")
    .filter((line) => line.startsWith("- ") && line.includes(" first shown "));

const short = (commit: string): string => commit.slice(0, 12);

const since = (commit: string): string =>
  `first shown for commit \`${commit}\`, found again`;

/** Five lines that differ, and a finding about each of them. */
const five = [1, 2, 3, 4, 5].map((line) => ({
  ...DIVISION,
  path: "a.ts",
  from_line: line,
  to_line: line,
  problem: `Wrong on line ${line}.`,
}));
const fiveLines = five.map((_, at) => `count(${at});\n`).join("");
const allFive = [findings(...five), YES, YES, YES, YES, YES];

test.each(HOSTS)(
  "ARCH-FINDING-IDENTITY: a defect whose line moved is found again, and is not new, on %s",
  async (name) => {
    const desk = await pullRequestDesk(name, [
      ...found,
      findings({
        ...DIVISION,
        from_line: 12,
        to_line: 12,
        problem: "Nobody looks whether the cart is empty.",
      }),
      YES,
    ]);
    const first = desk.host.state.head;
    await desk.review();
    expect(desk.message()).not.toContain("Shown before");
    const above = Array.from({ length: 10 }, (_, at) => `// ${at}\n`).join("");
    const second = desk.push({
      // Its line has other spaces now, and is still the same line.
      "src/price.ts": `${above}export const share = (total, count) =>\n    total /  count;\n`,
    });

    const { code } = await desk.review();

    expect(code).toBe(0);
    const message = desk.message();
    expect(message).toContain(`commit \`${second}\``);
    expect(message).toContain("**vizzori: no new findings.**");
    expect(message).toContain("Read 1 of 1 changed file at");
    const [again, ...others] = listedIn(message);
    expect(others).toEqual([]);
    expect(message.indexOf("**Shown before**")).toBeLessThan(
      message.indexOf(again?.line ?? "**Shown"),
    );
    expect(again?.line).toMatch(
      new RegExp(
        `^\\*\\*1\\. Correctness, high\\*\\* · .* · first shown for commit \`${short(first)}\`, found again$`,
      ),
    );
    expect(again?.box).toBe(
      [
        "src/price.ts:12",
        "Nobody looks whether the cart is empty.",
        `Fails with: ${DIVISION.failure}`,
        `What follows: ${DIVISION.consequence}`,
      ].join("\n"),
    );
    expect(message).not.toMatch(/fixed|resolved/i);
  },
);

test("REVIEW-INCREMENTAL: a finding that is not found again stays, and nobody calls it fixed", async () => {
  const desk = await pullRequestDesk("GitHub", [
    ...found,
    findings(),
    findings(DIVISION),
    verdict("refuted"),
    ...found,
  ]);
  const first = desk.host.state.head;
  await desk.review();
  const second = desk.push({ "src/more.ts": "export const more = 1;\n" });

  // Nobody reports it, and then somebody does and the second agent does not agree.
  for (const _ of ["not reported", "refuted"]) {
    await desk.review();

    const message = desk.message();
    expect(message).toContain("**vizzori: no new findings.**");
    expect(message).toContain("Not found again: 1");
    expect(message).toContain("Nobody checked why.");
    // It leads to the lines of the commit it was found in.
    expect(missedIn(message)).toEqual([
      expect.stringMatching(
        new RegExp(
          `^- Correctness, high · \\[price\\.ts, line 2\\]\\(\\S+/${first}/\\S+\\) · first shown for commit \`${short(first)}\`$`,
        ),
      ),
    ]);
    expect(listed(message)).toEqual([]);
    expect(message).not.toMatch(/fixed|resolved/i);
  }

  await desk.review();

  expect(listed(desk.message())).toEqual([
    `1. src/price.ts:2 | first shown for commit \`${short(first)}\`, found again`,
  ]);
  expect(missedIn(desk.message())).toEqual([]);
  expect(desk.message()).toContain(`commit \`${second}\``);
});

/** Long enough for git to tell a file that was written anew from one that was changed. */
const longFile = `${Array.from({ length: 20 }, (_, at) => `export const rate${at} = ${at} / 100;\n`).join("")}export const share = (total, count) => total / count;\n`;
const lastLine = { ...DIVISION, from_line: 21, to_line: 21 };

test.each([
  ["is gone", undefined],
  ["only says where it went", "// It is in src/money/share.ts now.\n"],
])(
  "REVIEW-INCREMENTAL: a finding is not new because its file has another name, and the old one %s",
  async (_what, left) => {
    const desk = await pullRequestDesk(
      "GitHub",
      [
        ...[findings(lastLine), YES],
        ...[findings({ ...lastLine, path: "src/money/share.ts" }), YES],
      ],
      branchOf({}, { "src/price.ts": longFile }),
    );
    const first = short(desk.host.state.head);
    await desk.review();
    desk.repository.git("switch", "--quiet", "my-branch");
    desk.repository.git("rm", "--quiet", "src/price.ts");
    desk.push({
      "src/money/share.ts": longFile,
      ...(left === undefined ? {} : { "src/price.ts": left }),
    });

    await desk.review();

    const message = desk.message();
    expect(message).toContain("no new findings.");
    expect(message).toContain(
      `first shown for commit \`${first}\`, found again`,
    );
    expect(message).toContain("src/money/share.ts:21");
    expect(desk.messages()).toHaveLength(1);
  },
);

test.each([
  ["a file of its own", "read();\ntotal / count;\n"],
  ["a copy of the old one", longFile],
])(
  "REVIEW-INCREMENTAL: the same wrong line in %s is new, when the first one was mended",
  async (_what, copy) => {
    const line = copy.split("\n").length - 1;
    const mended = copy.replace("/ count", "/ Math.max(count, 1)");
    const desk = await pullRequestDesk(
      "GitHub",
      ["a.ts", "b.ts"].flatMap((path) => [
        findings({ ...DIVISION, path, from_line: line, to_line: line }),
        YES,
      ]),
      branchOf({}, { "a.ts": copy }),
    );
    await desk.review();
    desk.push({ "a.ts": mended, "b.ts": copy });

    expect((await desk.review()).code).toBe(0);

    const message = desk.message();
    expect(message).toContain("**vizzori: 1 new finding.**");
    expect(message).toContain("Not found again: 1");
    expect(desk.messages()[1]).toContain("a new finding of high severity");
  },
);

test("REVIEW-BUDGET: what was shown before takes no place of the new", async () => {
  const desk = await pullRequestDesk(
    "GitHub",
    [...allFive, ...allFive, ...allFive],
    branchOf({}, { "a.ts": fiveLines }),
  );
  const first = short(desk.host.state.head);
  await desk.review();
  expect(desk.message()).toContain(
    "2 more were left out, because a review shows at most 3.",
  );
  const second = short(desk.push({ "b.ts": "export const b = 1;\n" }));

  await desk.review();

  const message = desk.message();
  expect(message).toContain("**vizzori: 2 new findings.**");
  expect(message).not.toContain("left out");
  expect(listed(message)).toEqual([
    "1. a.ts:4 | Wrong on line 4.",
    "2. a.ts:5 | Wrong on line 5.",
    `3. a.ts:1 | ${since(first)}`,
    `4. a.ts:2 | ${since(first)}`,
    `5. a.ts:3 | ${since(first)}`,
  ]);

  // The same commit once more, by hand.
  await desk.review();

  expect(desk.message()).toContain("**vizzori: no new findings.**");
  expect(listed(desk.message())).toEqual([
    ...[1, 2, 3].map((line) => `${line}. a.ts:${line} | ${since(first)}`),
    ...[4, 5].map((line) => `${line}. a.ts:${line} | ${since(second)}`),
  ]);
});

test("REVIEW-FAIL-LOUD: a review that did not happen forgets nothing, and claims nothing", async () => {
  const desk = await pullRequestDesk("GitHub", [
    ...found,
    { kind: "error", status: 402, message: "No money." },
    ...found,
  ]);
  const first = short(desk.host.state.head);
  await desk.review();
  desk.push({ "src/more.ts": "export const more = 1;\n" });

  expect((await desk.review()).code).toBe(1);

  const message = desk.message();
  expect(message).toContain("**vizzori: the review did not happen.**");
  expect(message).toContain("Nobody looked whether they are still there.");
  expect(listed(message)).toEqual([
    `1. src/price.ts:2 | first shown for commit \`${first}\``,
  ]);
  expect(message).not.toMatch(/found again|no (new )?findings/i);

  await desk.review();

  expect(listed(desk.message())).toEqual([
    `1. src/price.ts:2 | ${since(first)}`,
  ]);
});

test("ARCH-FINDING-IDENTITY: the same wrong line in two places is one finding that names both", async () => {
  const twice = [2, 4].map((line) => ({
    ...DIVISION,
    path: "a.ts",
    from_line: line,
    to_line: line,
  }));
  const file = "one();\ntotal / count;\ntwo();\n  total / count;\n";
  const steps = [findings(...twice), YES, YES];
  const desk = await pullRequestDesk(
    "GitLab",
    [...steps, ...steps, findings(...twice), verdict("refuted"), YES],
    branchOf({}, { "a.ts": file }),
  );

  const { out } = await desk.review();

  expect(out).toContain("1 finding, read 1 of 1 files.");
  expect(out).toContain("1. a.ts:2, a.ts:4\n");
  expect(desk.message()).toContain("**vizzori: 1 finding.**");
  expect(listedIn(desk.message())[0]?.box).toMatch(/^a\.ts:2, a\.ts:4\n/);

  await desk.review();
  expect(listedIn(desk.message())[0]?.box).toMatch(/^a\.ts:2, a\.ts:4\n/);
  await desk.review();
  // Only where somebody confirmed it.
  expect(listedIn(desk.message())[0]?.box).toMatch(/^a\.ts:4\n/);
});

const block = "read();\ncheck();\ntotal / count;\nwrite();\n}\nread(2);\n}\n";

const about = ([from, to]: readonly [number, number]): object => ({
  ...DIVISION,
  path: "a.ts",
  from_line: from,
  to_line: to,
  problem: `Wrong in ${from}-${to}.`,
});

/** The first review finds one defect. Then all lines move down by two, and the second finds these. */
async function afterMoving(
  first: readonly [number, number],
  ...second: readonly (readonly [number, number])[]
): Promise<{ readonly message: string; readonly first: string }> {
  const desk = await pullRequestDesk(
    "GitHub",
    [
      findings(about(first)),
      YES,
      findings(...second.map(([from, to]) => about([from + 2, to + 2]))),
      ...second.map(() => YES),
    ],
    branchOf({}, { "a.ts": block }),
  );
  const { head } = desk.host.state;
  await desk.review();
  desk.push({ "a.ts": `above();\n\n${block}` });
  expect((await desk.review()).code).toBe(0);
  return { message: desk.message(), first: short(head) };
}

test.each([
  ["with one line more", [2, 4], [1, 4], "3-6"],
  ["with one line less", [1, 4], [2, 4], "4-6"],
  ["a line further down", [1, 3], [2, 4], "4-6"],
  ["together with the line below", [3, 3], [3, 4], "5-6"],
  ["together with a brace", [3, 4], [3, 5], "5-7"],
] as const)(
  "REVIEW-INCREMENTAL: a defect the model points at %s is not new",
  async (_how, before, after, lines) => {
    const { message, first } = await afterMoving(before, after);

    expect(message).toContain("**vizzori: no new findings.**");
    expect(listed(message)).toEqual([`1. a.ts:${lines} | ${since(first)}`]);
    // As the last review says it: the words before may be about other lines.
    expect(message).toContain(`Wrong in ${lines}.`);
  },
);

test.each([
  ["only the last line", [1, 4], [4, 5]],
  ["only a brace", [4, 5], [5, 6]],
  ["no line", [1, 2], [3, 4]],
] as const)(
  "REVIEW-INCREMENTAL: a finding that shares %s with an earlier one is new",
  async (_what, before, after) => {
    const { message } = await afterMoving(before, after);

    expect(message).toContain("**vizzori: 1 new finding.**");
    expect(listed(message)).toHaveLength(1);
    expect(missedIn(message)).toHaveLength(1);
  },
);

test("REVIEW-INCREMENTAL: of two findings about nearly the same lines, one is the earlier one", async () => {
  // The model takes them for two defects, so nobody hears less than that.
  const { message, first } = await afterMoving([2, 4], [1, 4], [2, 4]);

  expect(message).toContain("**vizzori: 1 new finding.**");
  expect(listed(message)).toEqual([
    "1. a.ts:3-6 | Wrong in 3-6.",
    `2. a.ts:4-6 | ${since(first)}`,
  ]);
});

test("RULES-REVIEWERS: a reviewer that is off says nothing about what it found before", async () => {
  const desk = await pullRequestDesk("GitLab", found);
  await desk.review();
  desk.repository.write({
    ".vizzori/review.yaml": "reviewers:\n  bugs:\n    mode: off\n",
  });
  desk.repository.commit();

  await desk.review();

  const message = desk.message();
  expect(message).toContain("Nothing was reviewed.");
  expect(message).toContain("The reviewer `bugs` is off.");
  expect(message).not.toContain(DIVISION.problem);
  expect(message).not.toMatch(/found again/i);
});

test("REVIEW-INCREMENTAL: it stays also when nothing was looked at", async () => {
  const desk = await pullRequestDesk("GitHub", found);
  await desk.review();
  desk.host.state.labels = ["vizzori-skip"];

  expect((await desk.review()).code).toBe(0);

  expect(desk.message()).toContain("**vizzori: not reviewed.**");
  expect(desk.message()).toContain(DIVISION.problem);
  expect(desk.message()).not.toMatch(/found again/i);

  desk.host.state.labels = [];
  // As it was before the change.
  desk.push({
    "src/price.ts": "export const share = (total, count) =>\n  total;\n",
  });

  expect((await desk.review()).code).toBe(0);

  expect(desk.message()).toContain("**vizzori: nothing to review.**");
  expect(desk.message()).toContain("No file differs.");
  expect(missedIn(desk.message())).toHaveLength(1);
});
