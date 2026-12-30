import { expect, test } from "vitest";
import { closedPathsIn as closedIn } from "../../src/collect/settings/repository/closed-paths.ts";

const closedPathsIn = (text: string, names: readonly string[] = ["bugs"]) =>
  closedIn(text, names);

/** Every field is known, and the value of one of them is refused. */
test.each([
  ["there are none", "reviewers: {}\nversion: 2\n", []],
  ["there is nothing at all", "# later\n", []],
  [
    "a mistake stands in another line",
    "skipLabel: 1\nclosedPaths: [a/**, b]\n",
    ["a/**", "b"],
  ],
  [
    "a reviewer asks for what it cannot have",
    'closedPaths:\n  - "a/**"\nreviewers:\n  bugs: { model: x, limits: { turns: no } }\n  mine: { uses: who }\n',
    ["a/**"],
  ],
  [
    "they are named in a comment as well",
    "# closedPaths: old\nclosedPaths: [b]\nversion: 2\n",
    ["b"],
  ],
  [
    "the lines end as on Windows",
    "closedPaths:\r\n  - b\r\nversion: 2\r\n",
    ["b"],
  ],
])("RULES-REVIEWERS: closed paths are found when %s", (_name, text, paths) => {
  expect(closedPathsIn(text)).toEqual({ ok: true, paths });
});

/** Each of these may close a file that a program does not see. */
test.each([
  ["a field nobody knows", "version: 1\nskip: 1\nclosedPaths: [b]\n", 2],
  ["a name with a slip", "version: 1\nclosePaths: [a]\n", 2],
  ["a name with another slip", "version: 1\ncloesdPaths: [a]\n", 2],
  ["a name in another language", "version: 1\nзакрыто: [a]\n", 2],
  ["a name in other letters", "closed-paths: [a]\n", 1],
  [
    "a name that is written with a sign for a letter",
    'version: 2\n"closed\\u0050aths": [a]\n',
    2,
  ],
  ["one below a reviewer", "reviewers:\n  bugs:\n    closedPaths: [a]\n", 3],
  [
    "one below the limits of a reviewer",
    "reviewers:\n  bugs:\n    limits:\n      closed: [a]\n",
    4,
  ],
  // Every object of the language has these, and no settings file.
  ["a name every object has", "version: 1\nconstructor: [customers]\n", 2],
  ["another such name", "version: 1\n__proto__: [customers]\n", 2],
  [
    "such a name below a reviewer",
    "reviewers:\n  bugs:\n    toString: [customers]\n",
    3,
  ],
  [
    "such a name below the limits of a reviewer",
    "reviewers:\n  bugs:\n    limits:\n      valueOf: [customers]\n",
    4,
  ],
  [
    "such a name in place of a reviewer",
    "reviewers:\n  constructor: { mode: off }\n",
    2,
  ],
  ["one in a list", "reviewers:\n  - closedPaths: [a]\n", 2],
  ["a reviewer nobody knows", "reviewers:\n  bug: { mode: off }\n", 2],
  ["a line that is no YAML", "closedPaths: [b]\nreviewers: [1, 2\n", 3],
  [
    "a list without an end",
    'version: 1\nclosedPaths: ["a", "b"\nreviewers: {}\n',
    3,
  ],
  ["an item that stands wrong", "closedPaths:\n    - a\n  - b\n", 3],
  ["two lists", "closedPaths: [a]\nversion: 1\nclosedPaths: [b]\n", 3],
  ["two files in one", "closedPaths: [a]\n---\nclosedPaths: [b]\n", 2],
  ["no list", "closedPaths: a/**\n", 1],
  ["nothing", "version: 2\nclosedPaths:\n", 2],
  ["a star without quotes", "closedPaths:\n  - a\n  - **/b\n", 3],
  ["a value from another place", "skipLabel: &a b\nclosedPaths: [*a]\n", 2],
  ["a pattern that finds nothing", "closedPaths:\n  - a\n  - ../b\n", 3],
  ["one that would open a file", 'closedPaths: ["!secrets/**", b]\n', 1],
  ["a number", "closedPaths: [1]\n", 1],
  ["a list in place of fields", "- closedPaths\n", 1],
])(
  "RULES-REVIEWERS: closed paths are not known with %s",
  (_name, text, line) => {
    expect(closedPathsIn(text)).toEqual({ ok: false, line });
  },
);

test.each([
  ["a list", "skills: [sql]", "skills"],
  ["text", "ladder: big", "ladder"],
  ["fields", "ladder: { closedPaths: [a] }", "ladder"],
])(
  "RULES-REVIEWERS: %s in a field that does not work yet is named, whatever else is wrong",
  (_name, field, later) => {
    expect(
      closedPathsIn(
        `closedPaths: [b]\nreviewers:\n  bugs:\n    ${field}\nversion: 2\n`,
      ),
    ).toEqual({ ok: false, line: 4, later: `reviewers.bugs.${later}` });
  },
);

test("RULES-REVIEWERS: a long file does not keep the search busy", () => {
  const before = process.cpuUsage();

  closedPathsIn(`skip: ${"clos".repeat(15_000)}\n`);

  expect(process.cpuUsage(before).user).toBeLessThan(1_000_000);
});
