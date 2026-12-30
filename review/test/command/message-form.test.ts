import { expect, test } from "vitest";
import { HOSTS } from "../host/dialects.ts";
import { pullRequestDesk } from "../host/pull-request-desk.ts";
import { branchOf, DIVISION, findings, verdict } from "./command.ts";
import { boxesOf, listedIn, outsideOf } from "./message.ts";

const YES = verdict("confirmed");

const at = (line: number, more: object = {}): object => ({
  ...DIVISION,
  path: "a.ts",
  from_line: line,
  to_line: line,
  ...more,
});

const lines = (many: number): string =>
  Array.from({ length: many }, (_, line) => `count(${line});\n`).join("");

test.each(HOSTS)(
  "REVIEW-MESSAGE: the first line says who wrote it and that it blocks nothing, and marks stand at the end, on %s",
  async (name) => {
    const desk = await pullRequestDesk(name, [findings(DIVISION), YES]);

    await desk.review();

    const all = desk.message().split("\n");
    expect(all[0]).toBe(
      "**vizzori: 1 finding.** An AI wrote this message. It is advice and blocks nothing.",
    );
    expect(all.slice(-2)).toEqual([
      expect.stringMatching(/^<!-- vizzori: shown \S+ \S+ -->$/),
      "<!-- vizzori: review -->",
    ]);
    expect(all.slice(0, -2).join("\n")).not.toContain("<!--");
  },
);

test("REVIEW-MESSAGE: nobody has to scroll to read a long sentence, and no line of it becomes a command", async () => {
  const words = Array.from({ length: 200 }, (_, word) => `/word${word}`);
  const desk = await pullRequestDesk("GitLab", [
    findings({ ...DIVISION, problem: `The words ${words.join(" ")}.` }),
    YES,
  ]);

  await desk.review();

  const [box = ""] = boxesOf(desk.message());
  expect(box).toContain("/word199.");
  const rows = box.split("\n");
  expect(Math.max(...rows.map(({ length }) => length))).toBeLessThan(95);
  expect(rows.filter((row) => /^\s*\//.test(row))).toEqual([]);
});

test("REVIEW-VERIFIED: a confirmed security finding over the limit keeps a line of its own", async () => {
  const desk = await pullRequestDesk(
    "GitHub",
    [
      findings(
        at(1),
        at(2),
        at(3),
        at(4, { severity: "low" }),
        at(5, { severity: "low", kind: "security", problem: "Anybody." }),
      ),
      ...[YES, YES, YES, YES, YES],
    ],
    branchOf({}, { "a.ts": lines(6) }),
  );

  const { out } = await desk.review();

  const message = desk.message();
  expect(listedIn(message)).toHaveLength(3);
  expect(message).toContain("2 more were left out");
  expect(outsideOf(message)).toMatch(
    /^- Confirmed, and left out: Security, low · \[a\.ts, line 5\]\(http\S+#L5\)$/m,
  );
  // Only of the kinds that never vanish in a number.
  expect(message).not.toContain("line 4");
  expect(out).toContain(
    "Confirmed, and left out: security, severity low, at a.ts:5\n",
  );
});

test("REVIEW-MESSAGE: files that were not read are named, those of the check first", async () => {
  const many = Object.fromEntries(
    Array.from({ length: 30 }, (_, file) => [`a/${file}.ts`, "one();\n"]),
  );
  const desk = await pullRequestDesk(
    "GitHub",
    [findings()],
    branchOf(
      {
        ".vizzori/review.yaml": 'reviewers:\n  bugs:\n    paths: ["src/**"]\n',
      },
      { ...many, "src/a.ts": "a();\n", "ci/.gitlab-ci.yml": "a: b\n" },
    ),
  );

  await desk.review();

  // Also those that nobody was to read: "1 of 1" would say that all of it was reviewed.
  expect(desk.message()).toContain("Read 1 of 32 changed files at commit");
  expect(desk.message()).toMatch(
    /Left out by the settings: ci\/\.gitlab-ci\.yml, a\//,
  );
});
