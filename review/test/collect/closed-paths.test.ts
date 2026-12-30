import { expect, test } from "vitest";
import { closedPathsIn } from "../../src/collect/settings/repository/closed-paths.ts";

test.each([
  ["there are none", "reviewers: {}\nskip: 1\n", []],
  [
    "a mistake stands in another line",
    "skip: 1\nclosedPaths: [a/**, b]\n",
    ["a/**", "b"],
  ],
  [
    "another line is no YAML at all",
    'closedPaths:\n  - "a/**"\n  - b\nreviewers: [1, 2\n',
    ["a/**", "b"],
  ],
  ["one of them would open a file", 'closedPaths: ["!secrets/**", b]\n', ["b"]],
  [
    "they are named in a comment as well",
    "# closedPaths: old\nclosedPaths: [b]\nskip: 1\n",
    ["b"],
  ],
  [
    "the lines end as on Windows",
    "closedPaths:\r\n  - b\r\nskip: 1\r\n",
    ["b"],
  ],
])("RULES-REVIEWERS: closed paths are found when %s", (_name, text, paths) => {
  expect(closedPathsIn(text)).toEqual({ ok: true, paths });
});

/** Each of these may close a file that a program does not see. */
test.each([
  [
    "a list without an end",
    'skip: 1\nclosedPaths: ["a", "b"\nreviewers: {}\n',
    2,
  ],
  ["an item that stands wrong", "closedPaths:\n    - a\n  - b\nskip: 1\n", 3],
  ["no list", "closedPaths: a/**\n", 1],
  ["nothing", "skip: 1\nclosedPaths:\n", 2],
  ["a star without quotes", "closedPaths:\n  - a\n  - **/b\n", 3],
  ["a pattern that finds nothing", "closedPaths:\n  - a\n  - ../b\n", 3],
  ["a number", "closedPaths: [1]\n", 1],
  ["two lists", "closedPaths: [a]\nskip: 1\nclosedPaths: [b]\n", 3],
  ["one below a reviewer", "reviewers:\n  bugs:\n    closedPaths: [a]\n", 3],
  ["a name with a slip", "skip: 1\nclosePaths: [a]\n", 2],
  ["a name in other letters", "closed-paths: [a]\n", 1],
  ["a quotation above that has no end", 'skip: "1\nclosedPaths: [a]\n', 2],
])(
  "RULES-REVIEWERS: closed paths are not known with %s",
  (_name, text, line) => {
    expect(closedPathsIn(text)).toEqual({ ok: false, line });
  },
);

test("RULES-REVIEWERS: a long file does not keep the search busy", () => {
  const before = process.cpuUsage();

  closedPathsIn(`skip: ${"clos".repeat(15_000)}\n`);

  expect(process.cpuUsage(before).user).toBeLessThan(1_000_000);
});
