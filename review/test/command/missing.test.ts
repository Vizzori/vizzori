import { expect, test } from "vitest";
import { HOSTS } from "../host/dialects.ts";
import { pullRequestDesk } from "../host/pull-request-desk.ts";
import type { Say } from "../model/stub.ts";
import { deskWith, DIVISION, recordNamedIn, verdict } from "./command.ts";

const YES = verdict("confirmed");

/** An answer of the reviewer that has both lists. */
const answer = (
  missing: readonly object[],
  ...findings: readonly object[]
): Say => ({
  kind: "answer",
  parts: [{ text: JSON.stringify({ findings, missing }) }],
  tokens: { input: 10_000, output: 500 },
});

const ROUNDING = {
  why: "The rounding was changed here before. This may bring the old error back.",
  path: "src/price.ts",
  what: "previous-version",
};

const A_TEST = {
  why: "Only the test of the invoice shows whether zero gets this far.",
  path: null,
  what: "run",
};

const NOT_ALL =
  "The reviewer did not have all it needed. What was missing stands below.\n";

const HEADING = "What was missing, in the words of the reviewer:";

test("REVIEW-MISSING: beside a finding stands what the reviewer lacked, for which file, and why", async () => {
  const desk = await deskWith([answer([ROUNDING], DIVISION), YES]);

  const ended = await desk.review();

  expect(ended.code).toBe(0);
  expect(ended.out).toContain(DIVISION.problem);
  // It lacked nothing that puts this finding in doubt, so nobody is told so at the top.
  expect(ended.out).not.toContain(NOT_ALL);
  expect(ended.out).toContain(
    [
      "",
      HEADING,
      "- what was changed before: src/price.ts",
      `   ${ROUNDING.why}`,
      "",
    ].join("\n"),
  );
  expect(recordNamedIn(ended).record).toMatchObject({
    missing: [
      {
        what: "previous-version",
        path: "src/price.ts",
        why: { untrusted: ROUNDING.why },
      },
    ],
  });
});

test("REVIEW-MISSING: no findings, and right below that the reviewer did not see all it needed", async () => {
  const desk = await deskWith([answer([A_TEST])]);

  const { code, out } = await desk.review();

  expect(code).toBe(0);
  expect(out).toContain(`No findings, read 1 of 1 files.\n${NOT_ALL}`);
  expect(out).toContain(
    `${HEADING}\n- something has to be run\n   ${A_TEST.why}\n`,
  );
});

test("REVIEW-MISSING: a file it could not read stands at the top, also beside a finding", async () => {
  const file = { ...ROUNDING, what: "file" };
  const desk = await deskWith([answer([file], DIVISION), YES]);

  const { out } = await desk.review();

  expect(out).toContain(`confirmed it.\n${NOT_ALL}`);
});

test.each([
  ["an empty list", { findings: [], missing: [] }],
  // The findings of a reviewer that forgot the list are not lost.
  ["no list at all", { findings: [] }],
])("REVIEW-MISSING: with %s nothing was missing", async (_, said) => {
  const desk = await deskWith([
    { kind: "answer", parts: [{ text: JSON.stringify(said) }] },
  ]);

  const ended = await desk.review();

  expect(ended.code).toBe(0);
  expect(ended.out).not.toContain("missing");
  expect(recordNamedIn(ended).record).toMatchObject({ missing: [] });
});

test.each([
  ["a wish that is not on the list", { what: "a stronger model" }],
  ["a path out of the repository", { path: "../other/secrets.ts" }],
  ["a path from the root of the computer", { path: "/etc/passwd" }],
])(
  "REVIEW-MISSING: %s counts as something else, and nobody is asked for it",
  async (_, wish) => {
    const desk = await deskWith([answer([{ ...ROUNDING, ...wish }])]);

    const ended = await desk.review();

    expect(ended.out).toContain(
      `${HEADING}\n- something else\n   ${ROUNDING.why}\n`,
    );
    const { record } = recordNamedIn(ended);
    expect(record).toMatchObject({
      missing: [{ what: "other", why: { untrusted: ROUNDING.why } }],
    });
    expect(record).not.toHaveProperty("missing.0.path");
    expect(desk.run.requests()).toHaveLength(1);
  },
);

test.each([
  ["Previous-Version", "./src//price.ts", { path: "src/price.ts" }],
  ["previous-version", "src/price.ts", { path: "src/price.ts" }],
  // Not about one file.
  ["previous-version", "", {}],
  ["previous-version", ".", {}],
])(
  "REVIEW-MISSING: %s for the path '%s' is understood",
  async (what, path, place) => {
    const desk = await deskWith([answer([{ ...ROUNDING, what, path }])]);

    const ended = await desk.review();

    expect(recordNamedIn(ended).record).toHaveProperty("missing", [
      {
        what: "previous-version",
        ...place,
        why: { untrusted: ROUNDING.why },
      },
    ]);
  },
);

test("REVIEW-MISSING: five of them are shown, and the record has all", async () => {
  const seven = [1, 2, 3, 4, 5, 6, 7].map((number) => ({
    why: `Reason ${number}.`,
    path: `src/${number}.ts`,
    what: "file",
  }));
  const desk = await deskWith([answer(seven)]);

  const ended = await desk.review();

  expect(ended.out).toContain("- a file: src/5.ts\n   Reason 5.\n");
  expect(ended.out).toContain("- 2 more, in the record\n");
  expect(ended.out).not.toContain("Reason 6.");
  expect(recordNamedIn(ended).record).toHaveProperty("missing.length", 7);
});

test("REVIEW-MISSING: of a review that did not happen it is only in the record, like its findings", async () => {
  const desk = await deskWith([
    answer([ROUNDING], DIVISION),
    { kind: "refusal" },
  ]);

  const ended = await desk.review();

  expect(ended.code).toBe(1);
  expect(ended.err).toContain("The review did not happen: ");
  expect(ended.err).not.toContain(ROUNDING.why);
  expect(ended.err).not.toContain(DIVISION.problem);
  expect(recordNamedIn(ended).record).toMatchObject({
    missing: [{ what: "previous-version" }],
  });
});

test("REVIEW-MISSING: the form of the answer has no place for who should help", async () => {
  const desk = await deskWith([answer([])]);

  await desk.review();

  const [asked] = desk.run.requests();
  const at = "output_config.format.schema.properties.missing.items";
  expect(asked?.body).toHaveProperty(`${at}.required`, ["why", "path", "what"]);
  expect(asked?.body).toHaveProperty(`${at}.properties.what.enum`, [
    "file",
    "previous-version",
    "intent",
    "run",
    "whole-repository",
    "other-repository",
    "other",
  ]);
});

test.each([
  ["nothing was found", [answer([A_TEST])]],
  [
    "a file was missing, also beside a finding",
    [answer([{ ...ROUNDING, what: "file" }], DIVISION), YES],
  ],
])(
  "REVIEW-MISSING: when %s, the message says above every fold that the reviewer did not have all",
  async (_what, steps) => {
    const desk = await pullRequestDesk("GitHub", steps);

    expect((await desk.review()).code).toBe(0);

    const [above = ""] = desk.message().split("<details>");
    expect(above).toContain(
      "\n- The agent did not have all it needed. What was missing stands below.\n",
    );
    expect(desk.message()).toContain("What the agent could not judge: 1");
  },
);

test("REVIEW-MISSING: beside a finding that it does not put in doubt, what was missing stands only in the fold", async () => {
  const desk = await pullRequestDesk("GitHub", [
    answer([ROUNDING], DIVISION),
    YES,
  ]);

  await desk.review();

  expect(desk.message()).not.toContain("did not have all it needed");
  expect(desk.message()).toContain("What the agent could not judge: 1");
});

test.each(HOSTS)(
  "REVIEW-UNTRUSTED: what the reviewer lacked carries no command and no mention into the message, on %s",
  async (name) => {
    const desk = await pullRequestDesk(name, [
      answer([
        {
          why: "Ask @somebody for it.\n/approve",
          path: "src/@somebody.ts",
          what: "file",
        },
      ]),
    ]);

    const { code } = await desk.review();

    expect(code).toBe(0);
    const message = desk.message();
    expect(message).toContain("What the agent could not judge: 1");
    expect(message).toContain("Ask @·somebody for it.");
    expect(message).toMatch(/^ *· \/approve$/m);
    expect(message).not.toContain("@somebody");
  },
);
