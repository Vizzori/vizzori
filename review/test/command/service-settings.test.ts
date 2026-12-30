import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { StubStep } from "../model/stub.ts";
import { WINDOWS } from "../windows.ts";
import {
  BRANCHES,
  branchOf,
  deskWith,
  divides,
  DIVISION,
  emptyFolder,
  findings,
  recordNamedIn,
  start,
  verdict,
  type Ended,
  type Files,
} from "./command.ts";

const FOUND = [findings(DIVISION), verdict("confirmed")];

/** A review of a branch, by a service that somebody has set up. */
async function reviewWith(
  settings: string,
  steps: readonly StubStep[],
  repository = divides(),
  ...more: readonly string[]
): Promise<{ readonly ended: Ended; readonly models: readonly unknown[] }> {
  const desk = await deskWith(steps, repository);
  const file = join(emptyFolder(), "service.yaml");
  writeFileSync(file, settings);
  const ended = await start(["review", ...BRANCHES, ...more], {
    folder: repository.folder,
    environment: { ...desk.environment, VIZZORI_SERVICE_SETTINGS: file },
  }).ended;
  const models = desk.run
    .requests()
    .map(({ body }) =>
      typeof body === "object" && body !== null && "model" in body
        ? body.model
        : undefined,
    );
  return { ended, models };
}

/** The repository of a team that chose a model. */
const choosing = (model: string) => {
  const settings: Files = {
    ".vizzori/review.yaml": `reviewers:\n  bugs:\n    model: ${model}\n`,
  };
  const path = "src/price.ts";
  return branchOf(
    {
      ...settings,
      [path]: "export const share = (total, count) =>\n  total;\n",
    },
    {
      [path]: "export const share = (total, count) =>\n  total / count;\n",
    },
  );
};

const NEW_MODEL = `
models:
  anthropic/claude-new-1: { input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 }
aliases: { strong: anthropic/claude-new-1, verifier: anthropic/claude-new-1 }
`;

test("MODEL-CHOICE: whoever runs the service names the models and their prices, without another release", async () => {
  const { ended, models } = await reviewWith(NEW_MODEL, FOUND);

  expect(ended.code).toBe(0);
  expect(models).toEqual(["claude-new-1", "claude-new-1"]);
  // 11,000 tokens in at $1 and 600 out at $5 a million.
  expect(recordNamedIn(ended).record).toMatchObject({ microDollars: 14_000 });
});

test("MODEL-CHOICE: a repository chooses among the allowed models", async () => {
  const { ended, models } = await reviewWith(
    `${NEW_MODEL}  # and one more\n`.replace(
      "aliases:",
      "  anthropic/claude-new-2: { input: 2, cacheWrite: 2, cacheRead: 0.2, output: 9 }\naliases:",
    ),
    FOUND,
    choosing("anthropic/claude-new-2"),
  );

  expect(ended.code).toBe(0);
  expect(models).toEqual(["claude-new-2", "claude-new-1"]);
});

test("MODEL-CHOICE: a model that is not on the list is refused with its line, and gets nothing", async () => {
  const { ended, models } = await reviewWith(
    NEW_MODEL,
    [findings()],
    choosing("anthropic/claude-opus-5-6"),
  );

  // The settings from before the mistake count, and there were none. So the release says which model.
  expect(ended.code).toBe(0);
  expect(ended.err).toContain(
    "line 3: reviewers.bugs.model must be one of strong, verifier, anthropic/claude-new-1",
  );
  expect(models).toEqual(["claude-new-1"]);
});

test.each([
  ["a field nobody knows", "modells: {}", "line 1: there is no field modells"],
  [
    "a price that is no number",
    "models:\n  anthropic/a: { input: free, cacheWrite: 1, cacheRead: 1, output: 1 }",
    "line 2: models.anthropic/a.input must be a number of dollars",
  ],
  [
    "a model of another provider",
    "models:\n  other/a: { input: 1, cacheWrite: 1, cacheRead: 1, output: 1 }",
    "line 2: models.other/a must be a model with its provider",
  ],
  [
    "an alias for a model that is not allowed",
    "aliases: { strong: anthropic/gone, verifier: anthropic/claude-opus-5-5 }",
    "aliases.strong stands for a model that is not one of the allowed ones",
  ],
  [
    "a reviewer without a definition",
    "reviewers:\n  careful: {}",
    "line 2: reviewers.careful must be one of bugs",
  ],
  [
    "a skill, while skills do not work",
    "reviewers:\n  bugs:\n    skills: [sql]",
    "line 3: reviewers.bugs.skills must be empty. It comes later and does not work yet, so take the value out",
  ],
  [
    "a ladder, while it does not work",
    "reviewers:\n  bugs:\n    ladder: [big]",
    "line 3: reviewers.bugs.ladder must be empty. It comes later and does not work yet, so take the value out",
  ],
  ["no reviewer", "reviewers: {}", "it names no reviewer"],
  [
    "paths that a repository would open again",
    'reviewers:\n  bugs:\n    paths: ["src/**"]',
    "line 3: reviewers.bugs.paths must be a list of patterns that begin with !",
  ],
  [
    "no alias that the reviewer needs",
    "aliases: { verifier: anthropic/claude-opus-5-5 }",
    "model: strong is not one of the allowed models",
  ],
])(
  "RULES-REVIEWERS: settings of the service with %s stop every review",
  async (_name, settings, why) => {
    const { ended, models } = await reviewWith(settings, []);

    expect(ended.code).toBe(1);
    expect(ended.err).toMatch(/^The review did not happen: /);
    expect(ended.err).toContain(why);
    expect(models).toEqual([]);
  },
);

test("RULES-REVIEWERS: whoever runs the service names the reviewers every repository has", async () => {
  const { ended, models } = await reviewWith(
    "reviewers: { careful: { uses: bugs, model: anthropic/claude-opus-5-6 } }",
    FOUND,
  );

  expect(ended.code).toBe(0);
  expect(models).toEqual(["claude-opus-5-6", "claude-opus-5-5"]);
  expect(recordNamedIn(ended).record).toMatchObject({
    settings: { id: "careful", uses: "bugs" },
    sources: { model: { from: "service settings" } },
  });
});

test("RULES-REVIEWERS: settings of the service that are not there are not passed over", async () => {
  const desk = await deskWith([]);

  const { code, err } = await start(["review", ...BRANCHES], {
    folder: desk.repository.folder,
    environment: {
      ...desk.environment,
      VIZZORI_SERVICE_SETTINGS: join(emptyFolder(), "gone.yaml"),
    },
  }).ended;

  expect(code).toBe(1);
  expect(err).toContain("gone.yaml: it cannot be read");
});

test("ARCH-NO-EXECUTION: whoever runs the service closes more files than the release, and opens none of its own", async () => {
  const { ended } = await reviewWith(
    'closedPaths: ["customers", "**/.env"]\n',
    [findings()],
    branchOf(
      {},
      {
        ".env": "A=1\n",
        "keys/a.pem": "B\n",
        "customers/c.ts": "c();\n",
        "src/d.ts": "d();\n",
      },
    ),
  );

  expect(ended.code).toBe(0);
  const { record, text } = recordNamedIn(ended);
  expect(record).toMatchObject({
    files: {
      changed: ["src/d.ts"],
      closed: [".env", "customers/c.ts", "keys/a.pem"],
    },
  });
  // The other one is of the release already.
  expect(text.match(/"service settings"/g)).toHaveLength(1);
});

test("RULES-REVIEWERS: settings of the service that the author of a change could write are refused", async () => {
  const repository = divides();
  const settings = { "own/service.yaml": "closedPaths: []\n" };
  repository.write({ ...settings, ".gitignore": "own/\ncopy/\n" });
  repository.git("worktree", "add", "--quiet", "--detach", "copy", "main");
  const desk = await deskWith([], repository);
  const { folder } = repository;
  writeFileSync(join(folder, "copy", "service.yaml"), "");
  const elsewhere = join(emptyFolder(), "link.yaml");
  if (!WINDOWS) symlinkSync(join(folder, "own/service.yaml"), elsewhere);

  for (const [file, why] of [
    ["own/service.yaml", "must be an absolute path"],
    [join(folder, "own/service.yaml"), "must not lie in a repository"],
    [join(folder, "copy/service.yaml"), "must not lie in a repository"],
    ...(WINDOWS ? [] : [[elsewhere, "must not lie in a repository"] as const]),
  ] as const) {
    const { code, err } = await start(["review", ...BRANCHES], {
      folder: join(folder, "src"),
      environment: { ...desk.environment, VIZZORI_SERVICE_SETTINGS: file },
    }).ended;

    expect(code).toBe(1);
    expect(err).toMatch(/^The review did not happen: VIZZORI_SERVICE_SETTINGS/);
    expect(err).toContain(why);
  }
});

test("RULES-REVIEWERS: a second entry of a repository is no way around what the service decided", async () => {
  const settings = [
    "reviewers:",
    "  bugs:",
    '    paths: ["!src/generated/**"]',
    "    maxFindings: 2",
    "    limits: { usdPerRun: 1, turns: 9 }",
  ].join("\n");
  const wants =
    "maxFindings: 9, limits: { usdPerRun: 5, turns: 4, minutes: 20 }";
  const repository = branchOf(
    {
      ".vizzori/review.yaml": `reviewers:\n  bugs: { ${wants} }\n  mine: { uses: bugs, ${wants} }\n`,
    },
    { "src/a.ts": "a();\n", "src/generated/b.ts": "b();\n" },
  );

  for (const name of ["bugs", "mine"]) {
    const { ended } = await reviewWith(
      settings,
      [findings()],
      repository,
      "--reviewer",
      name,
    );

    expect(recordNamedIn(ended).record).toMatchObject({
      files: { changed: ["src/a.ts"], leftOut: ["src/generated/b.ts"] },
      settings: {
        id: name,
        maxFindings: 2,
        limits: { microDollars: 1_000_000, turns: 4, timeMs: 1_200_000 },
      },
      sources: { maxFindings: { from: "service settings" } },
    });
  }
});

test("RULES-REVIEWERS: what the service turned off stays off, under every name", async () => {
  const { ended, models } = await reviewWith(
    "reviewers: { bugs: { mode: off } }",
    [],
    branchOf(
      {
        ".vizzori/review.yaml":
          "reviewers:\n  bugs: { mode: on }\n  mine: { uses: bugs, mode: on }\n",
      },
      { "src/a.ts": "a();\n" },
    ),
  );

  expect(ended.code).toBe(0);
  expect(models).toEqual([]);
  expect(recordNamedIn(ended).record).toMatchObject({
    outcome: { kind: "off" },
  });
});
