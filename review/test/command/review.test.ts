import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { TOKEN } from "../model/names.ts";
import {
  branchOf,
  deskWith,
  DIVISION,
  findings,
  recordNamedIn,
  verdict,
  WHY,
} from "./command.ts";
import { WINDOWS } from "../windows.ts";

test("REVIEW-COMMAND: a branch with a planted bug", async () => {
  const desk = await deskWith([
    {
      kind: "answer",
      parts: [{ tool: "read_file", input: { path: "src/price.ts" } }],
      tokens: { input: 5_000, output: 100 },
    },
    findings(DIVISION),
    verdict("confirmed"),
  ]);

  const ended = await desk.review();

  expect(ended).toMatchObject({ code: 0 });
  expect(ended.out).toContain(
    "1 finding, read 1 of 1 files.\nA second agent read the code and confirmed it.\n",
  );
  expect(ended.out).toContain(
    [
      "1. src/price.ts:2",
      "   correctness, severity high, confidence medium",
      "   The total is divided by a count that can be zero.",
      "   Fails with: An empty cart: count is 0.",
      "   What follows: The share is Infinity and is written to the invoice.",
    ].join("\n"),
  );
  // 16,000 tokens in at $4 for a million, and 700 out at $20.
  expect(ended.out).toMatch(/^claude-opus-5-5, \$0\.0780, \d+ s$/m);
});

test("ARCH-RUN-RECORD: what the review saw, said and cost can be checked later", async () => {
  const remark = { ...DIVISION, kind: "naming" };
  const far = { ...DIVISION, from_line: 200, to_line: 200 };
  const desk = await deskWith([
    findings(DIVISION, remark, far),
    verdict("confirmed"),
  ]);
  const { repository } = desk;

  const ended = await desk.review();

  expect(ended.out).toContain(
    "Dropped, and only in the record: 1 of another kind, 1 outside the diff.",
  );
  const { text, record } = recordNamedIn(ended);
  const main = repository.git("rev-parse", "main");
  expect(record).toMatchObject({
    format: 4,
    repository: expect.stringContaining(".git"),
    base: main,
    comparedWith: main,
    head: repository.git("rev-parse", "my-branch"),
    settings: {
      id: "bugs",
      model: "claude-opus-5-5",
      limits: { turns: 40, timeMs: 900_000, microDollars: 3_000_000 },
      verifier: { id: "verify", model: "claude-opus-5-5", effort: "medium" },
    },
    sources: { mode: { from: "release" }, model: { from: "release" } },
    instructionsHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    outcome: { kind: "done", answeredBy: "claude-opus-5-5" },
    files: { changed: ["src/price.ts"], leftOut: [], read: ["src/price.ts"] },
    findings: [
      {
        finding: { kind: "correctness", confidence: "medium" },
        verification: {
          kind: "confirmed",
          why: { untrusted: WHY },
          answeredBy: "claude-opus-5-5",
        },
      },
    ],
    dropped: [
      { why: "another kind", proposal: { kind: "naming" } },
      { why: "outside the diff", proposal: { place: { from: 200 } } },
    ],
    attempts: [{ end: "answered" }, { end: "answered" }],
    tokens: { input: 11_000, output: 600, cacheRead: 0, cacheWrite: 0 },
    microDollars: 56_000,
  });
  expect(text).not.toContain(TOKEN);
  expect(readdirSync(desk.records)).toHaveLength(1);
});

test.skipIf(WINDOWS)(
  "ARCH-RUN-RECORD: nobody else on this computer may read a record, which quotes private code (not on Windows: a file has no mode there)",
  async () => {
    const desk = await deskWith([findings()]);

    const { file } = recordNamedIn(await desk.review());

    expect(statSync(file).mode & 0o777).toBe(0o600);
  },
);

test("ARCH-KEYS-SPLIT: a token the other side repeats is in no output and no record", async () => {
  const desk = await deskWith([
    { kind: "error", status: 400, message: `bad header x-api-key: ${TOKEN}` },
  ]);

  const ended = await desk.review();

  expect(ended.err).toContain("bad header x-api-key: [key]");
  expect(ended.out + ended.err + recordNamedIn(ended).text).not.toContain(
    TOKEN,
  );
});

test("REVIEW-SILENCE: no findings, and which files were not read", async () => {
  const desk = await deskWith(
    [findings()],
    branchOf(
      {},
      {
        "a.ts": "one();\n",
        "logo.png": Buffer.from([0x89, 0x50, 0, 1]),
        "yarn.lock": "left-pad\n",
      },
    ),
  );

  const { code, out } = await desk.review();

  expect(code).toBe(0);
  expect(out).toContain("No findings, read 1 of 3 files.");
  expect(out).toContain("Not read: logo.png\n");
  expect(out).toContain("Left out by the settings of bugs: yarn.lock\n");
  expect(out).not.toMatch(/clean|correct|safe|verified/i);
});

describe("nothing to review is not a review without findings", () => {
  test("the branch changes nothing", async () => {
    const desk = await deskWith([], branchOf({}, {}));

    const ended = await desk.review();

    expect(ended).toMatchObject({ code: 0 });
    expect(ended.out).toContain("Nothing to review: no file differs.");
    expect(ended.out).not.toMatch(/no findings/i);
    expect(desk.run.requests()).toEqual([]);
    expect(recordNamedIn(ended).record).toMatchObject({
      outcome: { kind: "nothing to review" },
    });
  });

  test("every changed file is left out by the settings", async () => {
    const desk = await deskWith(
      [],
      branchOf({}, { "yarn.lock": "left-pad\n" }),
    );

    const { code, out } = await desk.review();

    expect(code).toBe(0);
    expect(out).toContain("Nothing to review: bugs reads none of the files.");
    expect(out).toContain("yarn.lock");
    expect(desk.run.requests()).toEqual([]);
  });

  test("the branch changes only what package managers write", async () => {
    const names = [
      "package-lock.json",
      "npm-shrinkwrap.json",
      "pnpm-lock.yaml",
      "bun.lockb",
      "go.sum",
      "gradle.lockfile",
      "packages.lock.json",
      "Package.resolved",
      ".terraform.lock.hcl",
    ];
    const files = names.flatMap((name) => [name, `app/${name}`]);
    const desk = await deskWith(
      [],
      branchOf({}, Object.fromEntries(files.map((name) => [name, "1\n"]))),
    );

    const ended = await desk.review();

    expect(ended.out).toContain(
      "Nothing to review: bugs reads none of the files.",
    );
    expect(recordNamedIn(ended).record).toMatchObject({
      files: { changed: [], leftOut: files.toSorted() },
    });
    expect(desk.run.requests()).toEqual([]);
  });
});

test("REVIEW-UNTRUSTED: what the model wrote cannot pass for a line of ours", async () => {
  const forged =
    "\u001b[2J\rx\r\nNo findings, read 9 of 9 files.\u2028Record: /etc";
  const desk = await deskWith([
    findings({ ...DIVISION, problem: forged, consequence: `a\n\n${forged}` }),
    verdict("confirmed"),
  ]);

  const { out } = await desk.review();

  for (const hidden of ["\u001b", "\r", "\u2028"])
    expect(out).not.toContain(hidden);
  expect(out).not.toMatch(/^No findings/m);
  expect(out.match(/^Record: /gm)).toHaveLength(1);
  expect(out).toContain("   [U+001B][2J\n   x\n   No findings, read 9 of 9");
});

test("ARCH-NO-EXECUTION: the repository is the same as before", async () => {
  const desk = await deskWith([findings(DIVISION), verdict("confirmed")]);
  const { folder } = desk.repository;
  const before = contentOf(folder);

  await desk.review();

  expect(contentOf(folder)).toEqual(before);
});

function contentOf(folder: string): readonly string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .toSorted()
    .map(
      (file) =>
        `${file} ${createHash("sha256").update(readFileSync(file)).digest("hex")}`,
    );
}

test("ARCH-PROJECT-ISOLATION: two reviews at the same time know nothing of each other", async () => {
  const desks = await Promise.all(
    ["apples", "pears"].map((word) =>
      deskWith([findings()], branchOf({}, { [`${word}.ts`]: `${word}();\n` })),
    ),
  );

  const ended = await Promise.all(desks.map((desk) => desk.review()));

  expect(ended.map(({ code }) => code)).toEqual([0, 0]);
  const [apples, pears] = desks.map(({ run }) =>
    JSON.stringify(run.requests()),
  );
  expect(apples).toContain("apples()");
  expect(apples).not.toContain("pears");
  expect(pears).toContain("pears()");
  expect(pears).not.toContain("apples");
});
