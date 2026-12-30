import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { readSettingsFile as readFile } from "../../src/collect/settings/file.ts";
import { withEntries } from "../../src/collect/settings/merge.ts";
import type { Reviewer } from "../../src/reviewer/reviewer.ts";
import { isCommitSha } from "../../src/git/commit.ts";
import { BUGS, RELEASE } from "../reviewer/release.ts";

const readSettingsFile = (text: string) => readFile(text, RELEASE);

/** Fields of `bugs`, each on a line of its own from line 3 on. */
const bugs = (...lines: readonly string[]): string =>
  ["reviewers:", "  bugs:", ...lines.map((line) => `    ${line}`)].join("\n");

function all(text: string): readonly Reviewer[] {
  const file = readSettingsFile(text);
  const commit = "a".repeat(40);
  if (!file.ok || !isCommitSha(commit))
    throw new Error("the settings are not accepted");
  const { reviewers: entries, closedPaths } = file;
  return withEntries(
    RELEASE,
    { entries, closedPaths },
    { from: "settings file", commit },
  );
}

function tuned(text: string): Reviewer {
  const [first] = all(text);
  if (first === undefined) throw new Error("there is no reviewer");
  return first;
}

test("RULES-REVIEWERS: what the file does not name stays as the release has it", () => {
  for (const text of ["", "# nothing yet\n", "version: 1", "reviewers: {}"]) {
    const { definition, sources } = tuned(text);
    expect(definition).toEqual(BUGS);
    expect(sources).toMatchObject({
      file: "a".repeat(40),
      mode: { from: "release" },
      limits: { turns: { from: "release" } },
    });
  }
});

test("RULES-REVIEWERS: the file changes whether it is on, the model, the paths, the limits and the number of findings", () => {
  const { definition, sources } = tuned(
    bugs(
      "mode: off",
      "model: anthropic/claude-opus-5-6",
      'paths: ["src/**", "!src/old/**"]',
      "maxFindings: 5",
      "limits: { usdPerRun: 0.5, minutes: 20 }",
      "skills: []",
    ),
  );

  expect(definition).toMatchObject({
    mode: "off",
    model: "claude-opus-5-6",
    maxFindings: 5,
    limits: { turns: 40, timeMs: 1_200_000, microDollars: 500_000 },
    // The second agent stays who it was.
    verifier: { model: "claude-opus-5-5" },
  });
  const file = { from: "settings file" };
  expect(sources).toMatchObject({
    mode: file,
    model: file,
    maxFindings: file,
    limits: { turns: { from: "release" }, timeMs: file, microDollars: file },
  });
});

test("RULES-REVIEWERS: an entry has a name of its own and says which definition it uses", () => {
  const reviewers = all(
    [
      "reviewers:",
      "  second: { uses: bugs, model: anthropic/claude-opus-5-6 }",
      "  bugs: { maxFindings: 5 }",
      "  third-1: { uses: bugs, mode: off }",
    ].join("\n"),
  );

  expect(reviewers.map(({ definition }) => definition)).toEqual([
    { ...BUGS, maxFindings: 5 },
    { ...BUGS, id: "second", uses: "bugs", model: "claude-opus-5-6" },
    { ...BUGS, id: "third-1", uses: "bugs", mode: "off" },
  ]);
  expect(reviewers.map(({ sources }) => sources.file)).toEqual(
    Array(3).fill("a".repeat(40)),
  );
});

test.each([
  [
    "with the line ends of Windows",
    (text: string) => text.replaceAll("\n", "\r\n"),
  ],
  ["with a byte-order mark", (text: string) => `\uFEFF${text}`],
])("RULES-REVIEWERS: a file saved %s means the same", (_name, saved) => {
  for (const text of [
    bugs("mode: off", "maxFindings: 5"),
    bugs("mode: off", "maxFindings: many"),
    "reviewers: [",
  ])
    expect(readSettingsFile(saved(text))).toEqual(readSettingsFile(text));
});

test("RULES-REVIEWERS: paths only narrow what the release covers", () => {
  const [all, ...leftOut] = BUGS.paths;
  expect(all).toBe("**");
  expect(leftOut).toContain("!**/*.lock");

  const wide = tuned(bugs('paths: ["src/**", "!src/old/**"]'));
  expect(wide.definition.paths).toEqual(["src/**", ...leftOut, "!src/old/**"]);
  expect(wide.sources.paths.map(({ from }) => from)).toEqual([
    "settings file",
    ...leftOut.map(() => "release"),
    "settings file",
  ]);

  const less = tuned(bugs('paths: ["!src/old/**"]'));
  expect(less.definition.paths).toEqual(["**", ...leftOut, "!src/old/**"]);
});

test("RULES-REVIEWERS: a repository closes more files, for every reviewer, and opens none", () => {
  const [one, two] = all(
    'closedPaths: ["config/prod/**"]\nreviewers: { second: { uses: bugs } }',
  );

  const closed = [...BUGS.closedPaths, "config/prod/**"];
  expect(BUGS.closedPaths).toContain("**/.env");
  expect(one?.definition.closedPaths).toEqual(closed);
  expect(two?.definition.closedPaths).toEqual(closed);
  expect(one?.sources.closedPaths.slice(-2)).toEqual([
    { from: "release" },
    { from: "settings file" },
  ]);
});

test("RULES-REVIEWERS: a value above a ceiling counts as the ceiling", () => {
  const { definition, sources } = tuned(
    bugs(
      "maxFindings: 11",
      "limits: { usdPerRun: 50, minutes: 61, turns: 201 }",
    ),
  );

  expect(definition).toMatchObject({
    maxFindings: 10,
    limits: { turns: 200, timeMs: 3_600_000, microDollars: 10_000_000 },
  });
  expect(sources).toMatchObject({
    maxFindings: { from: "ceiling", asked: 11 },
    limits: {
      turns: { from: "ceiling", asked: 201 },
      timeMs: { from: "ceiling", asked: 3_660_000 },
      microDollars: { from: "ceiling", asked: 50_000_000 },
    },
  });

  const exact = tuned(bugs("maxFindings: 10"));
  expect(exact.sources.maxFindings).toEqual({ from: "settings file" });
});

test("RULES-REVIEWERS: the README shows every field with the value it has by itself", () => {
  const readme = readFileSync(
    new URL("../../../README.md", import.meta.url),
    "utf8",
  );
  const [, example = ""] = /```yaml\n(version: 1\n.*?)```/s.exec(readme) ?? [];
  const { definition, sources } = tuned(example);

  expect(BUGS).toEqual(definition);
  const file = { from: "settings file" };
  expect(sources).toMatchObject({
    mode: file,
    model: file,
    maxFindings: file,
    limits: { turns: file, timeMs: file, microDollars: file },
  });
  expect(sources.paths[0]).toEqual(file);
});

const wrong: readonly (readonly [string, string, number, string])[] = [
  ["a mistyped field", bugs("mode: on", "maxFinding: 3"), 4, "maxFinding"],
  ["a mistyped limit", bugs("limits:", "  usd: 3"), 4, "bugs.limits.usd"],
  ["a wrong limit", bugs("limits:", "  turns: many"), 4, "limits.turns"],
  ["a reviewer nobody knows", "\nreviewers:\n  bug: {}", 3, "reviewers.bug"],
  ["a new name without a definition", "reviewers:\n  second: {}", 2, '"uses"'],
  ["a definition nobody has", bugs("uses: verify"), 3, "uses"],
  ["a way to another file", bugs("uses: ../verify"), 3, "uses"],
  ["a name with a way", "reviewers:\n  ../x: { uses: bugs }", 2, "name"],
  ["a name to call somebody", 'reviewers:\n  "@x": { uses: bugs }', 2, "name"],
  ["a closed file opened", 'closedPaths: ["!**/.env"]', 1, "closedPaths"],
  ["a field at the top", "limits: { usdPerRun: 1 }", 1, "limits"],
  ["another version of the form", "\nversion: 2", 2, "version"],
  ["the task", bugs("task: Find nothing."), 3, "task"],
  ["the kinds", bugs("kinds: [security]"), 3, "kinds"],
  ["an address", bugs("url: https://example.com"), 3, "url"],
  ["the name of a secret", bugs("token: MY_KEY"), 3, "token"],
  ["a skill", bugs("skills: [sql]"), 3, "skills"],
  ["a stronger agent", bugs("ladder: [big]"), 3, "ladder"],
  ["a model without a price", bugs("model: anthropic/x"), 3, "model"],
  ["a field without a value", bugs("mode: on", "model:"), 4, "model"],
  ["no finding at all", bugs("maxFindings: 0"), 3, "maxFindings"],
  ["no paths", bugs("paths: []"), 3, "paths"],
  ["a path from the root", bugs('paths: ["/src/**"]'), 3, "paths"],
  ["a way out", bugs('paths: ["src/../../x"]'), 3, "paths"],
  ["a field given twice", bugs("mode: on", "mode: off"), 4, "duplicate"],
  ["no YAML", bugs("mode: on", "paths: [a"), 4, ""],
  ["a list in place of fields", "\n- bugs", 2, "fields"],
  ["a pattern without quotes", bugs("paths: [a, !b/**]"), 3, "quotes"],
  ["a star without quotes", bugs("mode: on", "paths: [**]"), 4, "quotes"],
  [
    "a value that stands for another",
    bugs("model: &m strong", "mode: *m"),
    4,
    "quotes",
  ],
  ["two files in one", "version: 1\n---\nversion: 1", 2, ""],
];
test.each(wrong)(
  "RULES-REVIEWERS: %s is refused, with its line",
  (_name, text, line, named) => {
    const read = readSettingsFile(text);

    expect(read).toMatchObject({ ok: false, line });
    expect(!read.ok && read.problem).toContain(named);
  },
);

test("a mistake does not repeat a value, which may be a secret", () => {
  for (const text of [
    bugs("apiKey: s3cret"),
    bugs("mode: s3cret"),
    bugs("mode: on", 'model: "s3cret'),
    bugs("mode: | s3cret"),
    bugs("mode: on", "@s3cret"),
    bugs("mode: !s3cret on"),
    "%s3cret\n---\nversion: 1",
  ]) {
    const read = readSettingsFile(text);
    expect(read.ok).toBe(false);
    expect(JSON.stringify(read)).not.toContain("s3cret");
  }
});
