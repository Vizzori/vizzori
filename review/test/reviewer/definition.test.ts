import { expect, test } from "vitest";
import {
  parseDefinition as parse,
  parseVerifier as parseAgent,
  readDefinition,
} from "../../src/reviewer/definition.ts";
import { BUGS, MODELS } from "./release.ts";

const parseDefinition = (text: string) => parse(text, MODELS);
const parseVerifier = (text: string) => parseAgent(text, MODELS);

test("RULES-REVIEWERS: bugs ships with its task, its kinds, its model and its limits", async () => {
  const read = await readDefinition("bugs", {
    models: MODELS,
    closedPaths: BUGS.closedPaths,
  });

  expect(read).toMatchObject({
    ok: true,
    definition: {
      id: "bugs",
      model: "claude-opus-5-5",
      effort: "medium",
      kinds: [
        "correctness",
        "error-handling",
        "security",
        "data-loss",
        "concurrency",
      ],
      paths: [
        "**",
        "!**/generated/**",
        "!**/*.lock",
        "!**/package-lock.json",
        "!**/npm-shrinkwrap.json",
        "!**/pnpm-lock.yaml",
        "!**/bun.lockb",
        "!**/go.sum",
        "!**/gradle.lockfile",
        "!**/packages.lock.json",
        "!**/Package.resolved",
        "!**/.terraform.lock.hcl",
      ],
      maxFindings: 3,
      limits: { turns: 40, timeMs: 900_000, microDollars: 3_000_000 },
      mode: "on",
      task: expect.stringMatching(/^Find defects this change introduces/),
      verifier: {
        id: "verify",
        model: "claude-opus-5-5",
        effort: "medium",
        task: expect.stringMatching(/confirmed[^]*refuted[^]*unsure/),
      },
    },
  });
});

const FIELDS = {
  id: "bugs",
  model: "strong",
  effort: "medium",
  kinds: "[correctness]",
  paths: '["**"]',
  maxFindings: "3",
  limits: "{ usdPerRun: 0.1, minutes: 1, turns: 2 }",
  mode: "on",
};

const file = (fields: Readonly<Record<string, string>>): string =>
  [
    "---",
    ...Object.entries({ ...FIELDS, ...fields }).map(
      ([name, value]) => `${name}: ${value}`,
    ),
    "---",
    "Find defects.",
  ].join("\n");

test("a definition may leave out what does not work yet, or leave it empty", () => {
  for (const fields of [{}, { skills: "[]", ladder: "" }]) {
    expect(parseDefinition(file(fields))).toMatchObject({ ok: true });
  }
});

test.each([
  [
    "with the line ends of Windows",
    (text: string) => text.replaceAll("\n", "\r\n"),
  ],
  ["with a byte-order mark", (text: string) => `\uFEFF${text}`],
])("RULES-REVIEWERS: a file saved %s is the same reviewer", (_name, saved) => {
  const text = file({}).replace("Find defects.", "Find defects.\nName them.");

  const read = parseDefinition(saved(text));

  expect(read.ok).toBe(true);
  expect(read).toEqual(parseDefinition(text));
});

test("a model may be named with its provider", () => {
  expect(
    parseDefinition(file({ model: "anthropic/claude-opus-5-6" })),
  ).toMatchObject({ ok: true, definition: { model: "claude-opus-5-6" } });
});

const wrong: readonly (readonly [string, string, string])[] = [
  ["a skill, while skills do not work", file({ skills: "[sql]" }), "skills"],
  ["a ladder, while it does not work", file({ ladder: "[a]" }), "ladder"],
  ["a field nobody knows", file({ maxFinding: "3" }), "maxFinding"],
  ["a kind nobody knows", file({ kinds: "[naming]" }), "kinds"],
  ["no kind at all", file({ kinds: "[]" }), "kinds"],
  ["a model without a price", file({ model: "anthropic/x" }), "model"],
  ["an alias nobody knows", file({ model: "best" }), "model"],
  // The settings of a repository could then widen what it reads.
  ["paths that begin with less", file({ paths: '["src/**"]' }), "paths"],
  ["paths of two kinds", file({ paths: '["**", "src/**"]' }), "paths"],
  ["a number as text", file({ maxFindings: '"3"' }), "maxFindings"],
  ["a part of a finding", file({ maxFindings: "0.5" }), "maxFindings"],
  [
    "a limit of nothing",
    file({ limits: "{ usdPerRun: 0, minutes: 1, turns: 2 }" }),
    "limits",
  ],
  [
    "a limit that is missing",
    file({ limits: "{ usdPerRun: 1, turns: 2 }" }),
    "limits",
  ],
  ["a field given twice", `${file({ mode: "on\nmode: off" })}`, "unique"],
  ["no task", file({}).replace("Find defects.", " \n"), "task"],
  ["no fields", "Find defects.", "---"],
];
test.each(wrong)("RULES-REVIEWERS: %s is refused", (_name, text, named) => {
  const read = parseDefinition(text);

  expect(read.ok).toBe(false);
  expect(!read.ok && read.problem).toContain(named);
});

test("RULES-REVIEWERS: what the second agent cannot use is refused as well", () => {
  const verifier = (fields: string): string =>
    `---\nid: verify\n${fields}\n---\nVerify.`;

  expect(parseVerifier(verifier("model: verifier\neffort: low"))).toMatchObject(
    { ok: true, definition: { model: "claude-opus-5-5", effort: "low" } },
  );
  for (const [fields, named] of [
    ["model: best\neffort: low", "model"],
    ["model: verifier\neffort: some", "effort"],
    ["model: verifier\neffort: low\nkinds: [security]", "kinds"],
  ] as const) {
    const read = parseVerifier(verifier(fields));
    expect(!read.ok && read.problem).toContain(named);
  }
});
