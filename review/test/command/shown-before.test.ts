import { expect, test } from "vitest";
import { HOSTS } from "../host/dialects.ts";
import { pullRequestDesk } from "../host/pull-request-desk.ts";
import { branchOf, DIVISION, findings, verdict } from "./command.ts";

const YES = verdict("confirmed");
const found = [findings(DIVISION), YES];

/** The number and the place of each finding, and what stands two lines below. */
const listed = (message: string): readonly string[] =>
  message
    .split("\n")
    .flatMap((line, at, lines) =>
      /^\d+\. /.test(line)
        ? [`${line} | ${(lines[at + 2] ?? "").trim().replace(/\.( .*)?$/, "")}`]
        : [],
    );

const short = (commit: string): string => commit.slice(0, 12);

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
    expect(message).toContain("No new findings, read 1 of 1 files.");
    expect(message).toContain(
      [
        "Shown before:",
        "",
        "1. src/price.ts:12",
        "   correctness, severity high, confidence medium",
        `   First shown for commit ${short(first)}. Found again.`,
        "   Nobody looks whether the cart is empty.",
        `   Fails with: ${DIVISION.failure}`,
        `   What follows: ${DIVISION.consequence}`,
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
    expect(message).toContain("No new findings, read");
    expect(message).toContain(
      `   First shown for commit ${short(first)}. Not found again. Its lines are those of commit ${short(first)}.\n   ${DIVISION.problem}`,
    );
    expect(message).not.toMatch(/fixed|resolved/i);
  }

  await desk.review();

  expect(desk.message()).toContain(
    `First shown for commit ${short(first)}. Found again.`,
  );
  expect(desk.message()).toContain(`commit \`${second}\``);
});

test("REVIEW-INCREMENTAL: a finding is not new because its file has another name", async () => {
  const desk = await pullRequestDesk("GitHub", [
    ...found,
    findings({ ...DIVISION, path: "src/money/share.ts", from_line: 2 }),
    verdict("confirmed"),
  ]);
  const first = short(desk.host.state.head);
  await desk.review();
  const { repository } = desk;
  desk.push({
    "src/money/share.ts": repository.git("show", "my-branch:src/price.ts"),
    "src/price.ts": "// It is in src/money/share.ts now.\n",
  });

  await desk.review();

  const message = desk.message();
  expect(message).toContain("No new findings");
  expect(message).toContain(`First shown for commit ${first}. Found again.`);
  expect(message).toContain("1. src/money/share.ts:2");
});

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
  expect(message).toContain("2 new findings, read 2 of 2 files.");
  expect(message).not.toContain("left out");
  expect(listed(message)).toEqual([
    "1. a.ts:4 | Wrong on line 4",
    "2. a.ts:5 | Wrong on line 5",
    `3. a.ts:1 | First shown for commit ${first}`,
    `4. a.ts:2 | First shown for commit ${first}`,
    `5. a.ts:3 | First shown for commit ${first}`,
  ]);

  // The same commit once more, by hand.
  await desk.review();

  expect(desk.message()).toContain("No new findings");
  expect(listed(desk.message())).toEqual([
    ...[1, 2, 3].map(
      (line) => `${line}. a.ts:${line} | First shown for commit ${first}`,
    ),
    ...[4, 5].map(
      (line) => `${line}. a.ts:${line} | First shown for commit ${second}`,
    ),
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
  expect(message).toContain("The review did not happen: the money");
  expect(message).toContain(
    `   First shown for commit ${first}. Its lines are those of commit ${first}.\n   ${DIVISION.problem}`,
  );
  expect(message).not.toMatch(/found again|no (new )?findings/i);

  await desk.review();

  expect(desk.message()).toContain(
    `First shown for commit ${first}. Found again.`,
  );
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

  for (const text of [out, desk.message()]) {
    expect(text).toContain("1 finding, read 1 of 1 files.");
    expect(text).toContain("1. a.ts:2, a.ts:4\n");
  }

  await desk.review();
  expect(desk.message()).toContain("1. a.ts:2, a.ts:4\n");
  await desk.review();
  // Only where somebody confirmed it.
  expect(desk.message()).toContain("1. a.ts:4\n");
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

    expect(message).toContain("No new findings");
    expect(listed(message)).toEqual([
      `1. a.ts:${lines} | First shown for commit ${first}`,
    ]);
    expect(message).toContain("Found again.");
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

    expect(message).toContain("1 new finding,");
    expect(listed(message)).toHaveLength(2);
    expect(message).toContain("Not found again.");
  },
);

test("REVIEW-INCREMENTAL: of two findings about nearly the same lines, one is the earlier one", async () => {
  // The model takes them for two defects, so nobody hears less than that.
  const { message, first } = await afterMoving([2, 4], [1, 4], [2, 4]);

  expect(message).toContain("1 new finding,");
  expect(listed(message)).toEqual([
    "1. a.ts:3-6 | Wrong in 3-6",
    `2. a.ts:4-6 | First shown for commit ${first}`,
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
  expect(message).toContain(DIVISION.problem);
  expect(message).not.toMatch(/found again/i);
});

test("REVIEW-INCREMENTAL: it stays also when nothing was looked at", async () => {
  const desk = await pullRequestDesk("GitHub", found);
  await desk.review();
  const onMain = (text: string): void => {
    desk.repository.write({ ".vizzori/review.yaml": text });
    desk.repository.commit();
  };
  onMain("reviewers:\n  bugs:\n    mood: good\n");

  expect((await desk.review()).code).toBe(1);

  expect(desk.message()).toContain("The review did not happen: ");
  expect(desk.message()).toContain(DIVISION.problem);
  expect(desk.message()).not.toMatch(/found again/i);

  onMain("reviewers:\n  bugs:\n    mode: on\n");
  // As it was before the change.
  desk.push({
    "src/price.ts": "export const share = (total, count) =>\n  total;\n",
  });

  expect((await desk.review()).code).toBe(0);

  expect(desk.message()).toContain("Nothing to review: no file differs.");
  expect(desk.message()).toContain("Not found again.");
  expect(desk.message()).toContain(DIVISION.problem);
});
