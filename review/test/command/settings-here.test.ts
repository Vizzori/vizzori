import { expect, test } from "vitest";
import type { StubStep } from "../model/stub.ts";
import {
  branchOf,
  deskWith,
  DIVISION,
  emptyFolder,
  findings,
  recordNamedIn,
  start,
  verdict,
  type Files,
} from "./command.ts";

const SETTINGS = ".vizzori/review.yaml";

const bugs = (fields: string): Files => ({
  [SETTINGS]: `reviewers:\n  bugs:\n    ${fields}\n`,
});

const divides = (main: Files, change: Files = {}) =>
  branchOf(
    {
      "src/price.ts": "export const share = (total, count) =>\n  total;\n",
      ...main,
    },
    {
      "src/price.ts":
        "export const share = (total, count) =>\n  total / count;\n",
      ...change,
    },
  );

test("RULES-REGISTERED-ONLY: a branch is reviewed by the settings of its base", async () => {
  const desk = await deskWith(
    [findings(DIVISION), verdict("confirmed")],
    divides(bugs("maxFindings: 2"), bugs("mode: off")),
  );
  const main = desk.repository.git("rev-parse", "main");

  const ended = await desk.review();

  expect(ended.code).toBe(0);
  expect(ended.err).toContain(`Settings: ${SETTINGS} at ${main}.`);
  expect(recordNamedIn(ended).record).toMatchObject({
    outcome: { kind: "done" },
    settings: { mode: "on", maxFindings: 2 },
    sources: { file: main },
  });
});

test("REVIEW-LIMITS: a lower limit of the settings stops the run, before a request that could pass it", async () => {
  const desk = await deskWith(
    [findings(DIVISION)],
    divides(bugs("limits: { usdPerRun: 0.01 }")),
  );

  const { code, err } = await desk.review();

  expect(code).toBe(1);
  expect(err).toContain("reached its limit of $0.01.");
  expect(desk.run.requests()).toHaveLength(0);
});

test("REVIEW-LIMITS: a reviewer that reads on and on leaves enough to verify what it found", async () => {
  const reads: StubStep = {
    kind: "answer",
    parts: [{ tool: "read_file", input: { path: "src/price.ts" } }],
  };
  const desk = await deskWith(
    [reads, reads, findings(DIVISION), verdict("confirmed")],
    divides(bugs("limits: { turns: 5 }")),
  );

  const ended = await desk.review();

  expect(ended.code).toBe(0);
  expect(ended.out).toContain(DIVISION.problem);
  // Whoever reads the result has to know that the reviewer did not look at all it wanted to.
  expect(ended.out).toContain(
    "The reviewer was stopped before it had read all it wanted, to leave enough of the limits for verifying.\n",
  );
  expect(recordNamedIn(ended).record).toMatchObject({
    outcome: { kind: "done" },
    files: { stoppedEarly: true },
  });
  expect(desk.run.requests()).toHaveLength(4);
});

test("REVIEW-LIMITS: the second agent does not read away what the other findings need", async () => {
  // $0.48 for each answer that reads.
  const reads: StubStep = {
    kind: "answer",
    parts: [{ tool: "read_file", input: { path: "src/price.ts" } }],
    tokens: { input: 120_000, output: 0 },
  };
  const other = { ...DIVISION, problem: "Another one." };
  const desk = await deskWith(
    [
      findings(DIVISION, other),
      reads,
      reads,
      reads,
      reads,
      verdict("confirmed"),
      verdict("confirmed"),
    ],
    divides({}),
  );

  const ended = await desk.review();

  // Of the $2.52 after its first answer the first one may use half. Then it hears that it has to end.
  const bodies = desk.run.requests().map(({ body }) => JSON.stringify(body));
  expect(bodies.map((body) => body.includes("Nothing more will be"))).toEqual([
    false,
    false,
    false,
    false,
    false,
    true,
    false,
  ]);
  expect(recordNamedIn(ended).record).toMatchObject({
    findings: [
      { verification: { kind: "confirmed" } },
      { verification: { kind: "confirmed" } },
    ],
  });
});

test("without settings the limit of the release counts for the command line", async () => {
  const desk = await deskWith([], divides({}));

  const { code, out, err } = await desk.review("--time-limit", "901");

  expect(code).toBe(2);
  expect(err).toContain("at most 900 seconds");
  expect(err).toContain("usage: vizzori review --base");
  expect(out).toBe("");
  expect(desk.run.requests()).toEqual([]);
});

test("the command line lowers the limit of the settings, and never raises it", async () => {
  const desk = await deskWith(
    [findings()],
    divides(bugs("limits: { minutes: 20 }")),
  );

  const above = await desk.review("--time-limit", "1201");
  expect(above.code).toBe(2);
  expect(above.err).toContain("at most 1200 seconds");
  expect(desk.run.requests()).toEqual([]);

  // More than the release has it, and that is what the team asked for.
  const below = await desk.review("--time-limit", "1000");
  expect(below.code).toBe(0);
  expect(recordNamedIn(below).record).toMatchObject({
    settings: { limits: { timeMs: 1_000_000 } },
    sources: { limits: { timeMs: { from: "command line" } } },
  });
});

const refused: readonly (readonly [string, Files, RegExp])[] = [
  ["a mistake in them", bugs("mode: maybe"), /line 3: .*bugs\.mode must be/],
];
test.each(refused)(
  "RULES-REVIEWERS: with %s in place of settings, those of the release count, and the person hears why",
  async (_name, files, why) => {
    const desk = await deskWith([findings()], divides(files));

    const ended = await desk.review();

    expect(ended.code).toBe(0);
    expect(ended.err).toContain(
      "The last settings that could be read are used",
    );
    expect(ended.err).toMatch(why);
    expect(recordNamedIn(ended).record).toMatchObject({
      settings: { mode: "on" },
    });
    const asked = await explain(desk.repository.folder);
    expect(asked.code).toBe(0);
    expect(asked.out).toContain(
      "The last settings that could be read are used",
    );
    expect(asked.out).toMatch(why);
    expect(asked.out).toContain("These are those of the release.");
    expect(asked.out).not.toContain("There is no ");
  },
);

test.each<readonly [string, Files | "link", RegExp]>([
  ["a link in their place", "link", /review\.yaml: .*is no file/],
  [
    "far too much of them",
    { [SETTINGS]: `# ${"x".repeat(70_000)}\n` },
    /review\.yaml: .*too large/,
  ],
  [
    "a slip in the name of the field",
    { [SETTINGS]: "version: 1\ncloesdPaths: [src/**]\n" },
    /closed cannot be read, in line 2 of the settings/,
  ],
  [
    "a name written with a sign for a letter",
    { [SETTINGS]: 'version: 2\n"closed\\u0050aths": [src/**]\n' },
    /closed cannot be read, in line 2 of the settings/,
  ],
  [
    "a pattern that would find nothing",
    { [SETTINGS]: 'version: 1\nclosedPaths: ["src/{a,b}/**"]\n' },
    /closed cannot be read, in line 2 of the settings/,
  ],
  [
    "closed paths that nobody can read",
    { [SETTINGS]: "version: 1\nclosedPaths: src/**\n" },
    /closed cannot be read, in line 2 of the settings/,
  ],
])(
  "RULES-REVIEWERS: with %s nobody knows which files are closed, so nothing goes to a model",
  async (_name, files, why) => {
    const repository = divides(files === "link" ? {} : files);
    if (files === "link") {
      repository.write({ ".vizzori/other.yaml": "version: 1\n" });
      repository.link(SETTINGS, "other.yaml");
      repository.commit();
    }
    const desk = await deskWith([], repository);

    const { code, err } = await desk.review();

    expect(code).toBe(1);
    expect(err).toContain("The review did not happen: which files are closed");
    expect(err).toMatch(why);
    expect(desk.run.requests()).toEqual([]);
  },
);

/** Whoever wrote one of these believes that it works, and it may close files. */
test.each([
  ".vizzori/reveiw.yaml",
  ".vizzori/review.yml",
  ".vizzori/Review.yaml",
  ".vizzori/review.yaml.txt",
  ".vizzori/more/review.yaml",
  ".Vizzori/review.yaml",
  ".vizori/review.yaml",
  "vizzori/review.yaml",
  "vizzori/review.yml",
  ".vizzori.yaml",
  ".vizzori.yml",
  ".vizzori",
])(
  "RULES-REVIEWERS: settings in %s, where nobody reads them, stop the review, and the result says where they belong",
  async (path) => {
    const repository = divides({ [path]: 'closedPaths: ["src/**"]\n' });
    const desk = await deskWith([], repository);

    const { code, err } = await desk.review();

    expect(code).toBe(1);
    expect(err).toContain("The review did not happen: which files are closed");
    expect(err).toContain(path.replace(/\/review.yaml$|$/, ""));
    expect(err).toContain(`must be called ${SETTINGS}`);
    expect(desk.run.requests()).toEqual([]);
    expect((await explain(repository.folder)).code).toBe(1);
  },
);

test("RULES-REVIEWERS: beside good settings, a file in our folder that nobody knows stops the review, too", async () => {
  const other = { ".vizzori/closed.yaml": 'closedPaths: ["src/**"]\n' };
  const desk = await deskWith([], divides({ ...bugs("mode: on"), ...other }));

  const { code, err } = await desk.review();

  expect(code).toBe(1);
  expect(err).toContain(".vizzori/closed.yaml: ");
  expect(desk.run.requests()).toEqual([]);
});

test.each(["review.yaml", "vizzori/readme.md", "docs/vizzori/review.yaml"])(
  "a file %s is not ours, and changes nothing",
  async (path) => {
    const desk = await deskWith(
      [findings()],
      divides({ [path]: "closedPaths: [src/**]\n" }),
    );

    const { code, err } = await desk.review();

    expect(code).toBe(0);
    expect(err).toContain("Settings: the release.");
  },
);

/** Needs no model and no key. */
const explain = (folder: string, ...more: string[]) =>
  start(["review", "config", "--explain", ...more], { folder }).ended;

test("RULES-REVIEWERS: config --explain shows every value, and where it came from", async () => {
  const repository = divides(
    bugs(
      '{ model: anthropic/claude-opus-5-6, paths: ["src/**"], maxFindings: 4, limits: { usdPerRun: 50 } }',
    ),
  );
  const main = repository.git("rev-parse", "main");

  const { code, out } = await explain(repository.folder);

  expect(code).toBe(0);
  const file = `${SETTINGS} at ${main}`;
  const rows = out.split("\n").map((line) => line.trim().split(/ {2,}/));
  for (const row of [
    ["mode", "on", "release"],
    ["model", "claude-opus-5-6", file],
    ["effort", "medium", "release"],
    ["kinds", "correctness", "release"],
    ["data-loss", "release"],
    ["paths", "src/**", file],
    ["!**/*.lock", "release"],
    ["maxFindings", "4", file],
    ["usdPerRun", "10", `ceiling of the release. ${file} asks for 50`],
    ["minutes", "15", "release"],
    ["turns", "40", "release"],
    ["verifier", "claude-opus-5-5", "release"],
  ])
    expect(rows).toContainEqual(row);
});

test("RULES-REVIEWERS: config --explain shows what holds for the repository as a whole", async () => {
  const { folder } = divides({
    [SETTINGS]: 'branches: ["release/*"]\nskipLabel: no robots\n',
  });

  const { out } = await explain(folder);

  const rows = out.split("\n").map((line) => line.trim().split(/ {2,}/));
  for (const row of [
    ["language", "en", "default"],
    ["skipLabel", "no robots", SETTINGS],
    ["branches", "the main branch, release/*", SETTINGS],
  ])
    expect(rows).toContainEqual(row);
});

test("config --explain shows any commit, and says when it has no settings", async () => {
  const repository = divides({}, bugs("mode: off"));

  const here = await explain(repository.folder);
  expect(here.code).toBe(0);
  expect(here.out).toContain(
    `There is no ${SETTINGS} at ${repository.git("rev-parse", "main")}`,
  );
  const there = await explain(repository.folder, "--base", "my-branch");
  expect(there.out).toMatch(/^mode +off +\.vizzori\/review\.yaml at /m);
});

test("RULES-REVIEWERS: config --explain shows the settings a review runs with when the newest cannot be used, and says what is wrong", async () => {
  const repository = divides(bugs("maxFindings: 4"));
  const good = repository.git("rev-parse", "main");
  repository.write({
    [SETTINGS]:
      'closedPaths: ["new/**"]\nreviewers:\n  bugs:\n    maxFindings: many\n',
  });
  repository.commit();
  const desk = await deskWith([findings()], repository);
  const { record } = recordNamedIn(await desk.review());

  const { code, out } = await explain(repository.folder);

  expect(code).toBe(0);
  expect(out).toContain("The last settings that could be read are used");
  expect(out).toContain(`${SETTINGS}, line 4: `);
  expect(out).toContain(`These are those of ${SETTINGS} at ${good}.`);
  expect(out).toMatch(new RegExp(`^maxFindings +4 +.* at ${good}$`, "m"));
  // What the newest one closes is closed all the same.
  expect(out).toMatch(/^(closedPaths)? +new\/\*\* /m);
  expect(record).toMatchObject({
    settings: { maxFindings: 4 },
    sources: { file: good },
  });
});

test("config --explain says what is wrong with the settings, and shows none when no review would happen", async () => {
  const { folder } = divides(bugs("maxFinding: 3"));

  const { code, out, err } = await explain(folder);

  expect(code).toBe(1);
  expect(out).toBe("");
  expect(err).toContain(`${SETTINGS}, line 3: there is no field`);
});

test.each([
  ["maxFinding: 3", "bugs.maxFinding. Did you mean maxFindings?"],
  ["limits: { usdPerRnu: 3 }", "limits.usdPerRnu. Did you mean usdPerRun?"],
  ["notify: true", "bugs.notify. There are only uses, mode, model, paths, "],
])(
  "RULES-REVIEWERS: with a field nobody knows, %s, the result says what there is and what to do",
  async (field, said) => {
    const desk = await deskWith([], divides(bugs(field)));

    const { code, err } = await desk.review();

    expect(code).toBe(1);
    expect(err).toContain(`${SETTINGS}, line 3: there is no field reviewers.`);
    expect(err).toContain(said);
    expect(err).toContain("Correct it or remove it on the main branch.");
    expect(err).toContain("The review happens again with the next push");
    expect(err).toContain("vizzori review");
    expect(desk.run.requests()).toEqual([]);
  },
);

test("config is only understood where there are settings to explain", async () => {
  const { folder } = divides({});
  const run = (where: string, ...args: string[]) =>
    start(["review", "config", ...args], { folder: where }).ended;

  expect(await run(folder)).toMatchObject({
    code: 2,
    err: expect.stringContaining("--explain"),
  });
  expect(await run(folder, "--explain", "--base", "gone")).toMatchObject({
    code: 1,
    err: expect.stringContaining("no branch or commit gone"),
  });
  expect(await run(emptyFolder(), "--explain")).toMatchObject({
    code: 1,
    err: expect.stringContaining("not in a git repository"),
  });
});
