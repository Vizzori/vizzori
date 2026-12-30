import { expect, test } from "vitest";
import { readSettingsFile } from "../../src/collect/settings/file.ts";
import { goesThere } from "../../src/collect/settings/repository/wishes.ts";
import { RELEASE } from "../reviewer/release.ts";

test("REVIEW-ROUND: a star stands for a part of the name of a branch, and nothing else has a meaning", () => {
  const cases: readonly (readonly [string, string, boolean])[] = [
    ["develop", "develop", true],
    ["develop", "develop2", false],
    ["develop", "my/develop", false],
    ["release/*", "release/7.1", true],
    ["release/*", "release/7/fix", false],
    ["release/*", "release", false],
    ["release/**", "release/7/fix", true],
    ["v1.2", "v1x2", false],
    ["a+b(c)", "a+b(c)", true],
    ["*-stable", "7-stable", true],
  ];
  for (const [pattern, branch, expected] of cases)
    expect([
      pattern,
      branch,
      goesThere(branch, { branches: [pattern] }),
    ]).toEqual([pattern, branch, expected]);
  expect(goesThere("main", { branches: [] })).toBe(false);
});

test("REVIEW-ROUND: a long name does not make a pattern slow", () => {
  const before = process.cpuUsage();

  goesThere(`${"a".repeat(250)}!`, { branches: ["**a**a**b"] });

  expect(process.cpuUsage(before).user).toBeLessThan(1_000_000);
});

test("RULES-REVIEWERS: what a repository wants as a whole is checked like the rest", () => {
  const wrong: readonly (readonly [string, RegExp])[] = [
    ["language: xx", /language must be one of en/],
    ["skipLabel: '`@all`'", /skipLabel must be the name of a label/],
    ["skipLabel: ''", /skipLabel must be/],
    ["branches: develop", /branches must be a list/],
    ["branches: ['a*b*c*d*']", /branches must be .*at most 3 stars/],
  ];
  for (const [line, problem] of wrong)
    expect(readSettingsFile(`version: 1\n${line}\n`, RELEASE)).toMatchObject({
      ok: false,
      line: 2,
      problem: expect.stringMatching(problem),
    });
  expect(
    readSettingsFile(
      "language: en\nskipLabel: Kein Review\nbranches: [dev]\n",
      RELEASE,
    ),
  ).toMatchObject({
    ok: true,
    wishes: { language: "en", skipLabel: "Kein Review", branches: ["dev"] },
  });
  expect(readSettingsFile("", RELEASE)).toMatchObject({
    wishes: { language: "en", skipLabel: "vizzori-skip", branches: [] },
  });
});
