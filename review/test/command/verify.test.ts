import { rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, inject, test, vi } from "vitest";
import { PAUSE_OF_AN_HOUR, type StubStep } from "../model/stub.ts";
import {
  branchOf,
  deskWith,
  DIVISION,
  findings,
  recordNamedIn,
  verdict,
  type Desk,
} from "./command.ts";
import { pressCtrlC } from "./ctrl-c.ts";
import { PATIENCE_MS } from "../patience.ts";

const OTHER = { ...DIVISION, problem: "Other words.", severity: "medium" };
const THIRD = { ...DIVISION, problem: "Third words.", severity: "low" };

const bodyOf = (desk: Desk, at: number): string =>
  JSON.stringify(desk.run.requests()[at]?.body);

/** How the record says each finding ended, in the order they were verified. */
const kindsIn = (record: unknown): unknown =>
  JSON.parse(JSON.stringify(record), (_name, value: unknown) =>
    typeof value === "object" && value !== null && "verification" in value
      ? value.verification
      : value,
  );

describe("REVIEW-VERIFIED: only what the second agent confirmed is shown", () => {
  test("a refuted finding is not shown", async () => {
    const reads: StubStep = {
      kind: "answer",
      parts: [{ tool: "read_file", input: { path: "src/cart.ts" } }],
    };
    const desk = await deskWith(
      [findings(DIVISION), reads, verdict("refuted")],
      branchOf(
        { "src/cart.ts": "if (count > 0) show(share(total, count));\n" },
        { "src/price.ts": "const share = (total, count) =>\n  total / count;" },
      ),
    );

    const ended = await desk.review();

    expect(ended.code).toBe(0);
    expect(ended.out).toContain("No findings, read 1 of 1 files.\n");
    expect(ended.out).toContain(
      "Not confirmed, and only in the record: 1 refuted.\n",
    );
    expect(ended.out).not.toContain(DIVISION.problem);
    expect(bodyOf(desk, 2)).toContain("if (count > 0) show");
    expect(recordNamedIn(ended).record).toMatchObject({
      outcome: { kind: "done" },
      findings: [
        {
          finding: { confidence: "medium", severity: "high" },
          verification: { kind: "refuted" },
        },
      ],
    });
  });

  test("neither is one it is unsure about, whatever the first one was sure of", async () => {
    const sure = { ...DIVISION, confidence: "high" };
    const unsure = { ...OTHER, confidence: "low" };
    const desk = await deskWith([
      findings(sure, unsure, THIRD),
      verdict("unsure"),
      verdict("confirmed"),
      verdict("refuted"),
    ]);

    const { out } = await desk.review();

    expect(out).toContain("1 finding, read 1 of 1 files.\n");
    expect(out).toContain("1. src/price.ts:2\n");
    expect(out).toContain("Other words.");
    expect(out).not.toContain(DIVISION.problem);
    expect(out).toContain(
      "Not confirmed, and only in the record: 1 unsure, 1 refuted.\n",
    );
  });

  test("MODEL-CHOICE: both models are named when they are not the same", async () => {
    const desk = await deskWith([
      findings(DIVISION),
      verdict("confirmed", { model: "claude-opus-5-6" }),
    ]);

    const { out } = await desk.review();

    expect(out).toMatch(/^claude-opus-5-5 and claude-opus-5-6, \$/m);
  });

  test("an answer that names no verdict is asked for again", async () => {
    const desk = await deskWith([
      findings(DIVISION),
      verdict("probably"),
      verdict("Confirmed"),
    ]);

    const { out } = await desk.review();

    expect(out).toContain("1 finding, read");
    expect(desk.run.requests()).toHaveLength(3);
  });
});

describe("ARCH-PIPELINE-ORDER: what the second agent gets", () => {
  test("the finding and the change, and nothing of what the first one thought", async () => {
    const desk = await deskWith([
      {
        kind: "answer",
        parts: [
          { text: "The reasoning goes on at length." },
          { tool: "read_file", input: { path: "README.md" } },
        ],
      },
      findings(DIVISION),
      verdict("confirmed"),
    ]);

    await desk.review();

    expect(bodyOf(desk, 1)).toContain("The reasoning goes on");
    const body = bodyOf(desk, 2);
    for (const words of [
      DIVISION.problem,
      DIVISION.failure,
      DIVISION.consequence,
      "+ 2 |   total / count;",
      "- 2 |   total;",
      "read_file",
    ])
      expect(body).toContain(words);
    expect(body).not.toContain("The reasoning goes on");
    expect(body).not.toContain("A shop.");
    // How sure the first one was would lead the second one on.
    expect(body).not.toMatch(/confidence|severity/);
  });

  test("a finding the check drops costs no request", async () => {
    const desk = await deskWith([
      findings(
        { ...DIVISION, kind: "naming" },
        { ...DIVISION, from_line: 200, to_line: 200 },
      ),
    ]);

    const { code, out } = await desk.review();

    expect(code).toBe(0);
    expect(out).toContain("No findings, read 1 of 1 files.\n");
    expect(desk.run.requests()).toHaveLength(1);
  });

  test("the change is the same for each finding, so it is paid for in full once", async () => {
    const desk = await deskWith([
      findings(DIVISION, OTHER),
      verdict("confirmed"),
      verdict("confirmed"),
    ]);

    await desk.review();

    const mark = '"cache_control":{"type":"ephemeral"}}';
    const [first, second] = [1, 2].map((at) => bodyOf(desk, at).split(mark));
    // The end of the system text, the end of the change, the end of the finding.
    expect(first).toHaveLength(4);
    expect(first?.slice(0, 2)).toEqual(second?.slice(0, 2));
    expect(first?.[1]).toContain("total / count");
    expect(first?.[2]).toContain(DIVISION.problem);
    expect(second?.[2]).toContain("Other words.");
  });
});

describe("a finding whose verification failed is not shown", () => {
  test("ARCH-PIPELINE-ORDER: the others are", async () => {
    const desk = await deskWith([
      findings(DIVISION, OTHER),
      { kind: "refusal" },
      verdict("confirmed"),
    ]);

    const ended = await desk.review();

    expect(ended.code).toBe(0);
    expect(ended.out).toContain(
      [
        "1 finding, read 1 of 1 files.",
        "A second agent read the code and confirmed it.",
        "1 finding was not verified: the model refused to answer.",
      ].join("\n"),
    );
    expect(ended.out).toContain("Other words.");
    expect(ended.out).not.toContain(DIVISION.problem);
    expect(kindsIn(recordNamedIn(ended).record)).toMatchObject({
      findings: [
        {
          kind: "not verified",
          because: { kind: "failed", reason: "model refused" },
        },
        { kind: "confirmed" },
      ],
    });
  });

  test("REVIEW-FAIL-LOUD: with no verdict at all, the review did not happen", async () => {
    const desk = await deskWith([
      findings(DIVISION, OTHER),
      { kind: "refusal" },
      { kind: "refusal" },
    ]);

    const ended = await desk.review();

    expect(ended).toMatchObject({ code: 1, out: "" });
    expect(ended.err).toContain(
      "The review did not happen: the model refused to answer.",
    );
    expect(ended.err).toContain(
      "2 findings were proposed, and 2 not verified.",
    );
    expect(ended.err).not.toMatch(/no findings/i);
    expect(ended.err).not.toContain("Other words.");
    expect(recordNamedIn(ended).record).toMatchObject({
      outcome: { kind: "failed", reason: "model refused" },
      findings: [{ finding: {} }, { finding: {} }],
    });
  });

  test("a repository that breaks on the way does not take the first verdict along", async () => {
    const reads: StubStep = {
      kind: "answer",
      parts: [{ tool: "read_file", input: { path: "src/price.ts" } }],
      delayMs: 1_000,
    };
    const desk = await deskWith([
      findings(DIVISION, OTHER),
      verdict("confirmed"),
      reads,
    ]);
    const { ended } = desk.start();
    await vi.waitFor(
      () => expect(desk.run.requests()).toHaveLength(3),
      PATIENCE_MS,
    );

    rmSync(join(desk.repository.folder, ".git", "objects"), {
      recursive: true,
    });

    const { code, out } = await ended;
    expect(code).toBe(0);
    expect(out).toContain(DIVISION.problem);
    expect(out).toContain(
      "1 finding was not verified: something broke on the way.",
    );
  });
});

describe("REVIEW-LIMITS: the second agent spends from the limits of the review", () => {
  // $3.20, and a review may cost $3.
  const dear = verdict("confirmed", { tokens: { input: 800_000, output: 0 } });

  test("the money runs out: what was confirmed is shown, and the rest is counted", async () => {
    const desk = await deskWith([
      // The most severe is verified first, whatever its place in the list.
      findings(THIRD, OTHER, DIVISION),
      dear,
      verdict("confirmed"),
    ]);

    const ended = await desk.review();

    expect(ended.code).toBe(0);
    expect(ended.out).toContain("1 finding, read 1 of 1 files.");
    expect(ended.out).toContain(DIVISION.problem);
    expect(ended.out).toContain(
      "2 findings were not verified: the review reached its limit of $3.00.\n",
    );
    expect(desk.run.requests()).toHaveLength(2);
    expect(kindsIn(recordNamedIn(ended).record)).toMatchObject({
      findings: [
        { kind: "confirmed" },
        { kind: "not verified", because: { kind: "stopped", by: "money" } },
        { kind: "not verified", because: { kind: "stopped", by: "money" } },
      ],
    });
  });

  test("nothing confirmed, and something not verified, does not look like a clean change", async () => {
    const desk = await deskWith([
      findings(DIVISION, OTHER),
      { ...dear, ...verdict("refuted"), tokens: { input: 800_000, output: 0 } },
    ]);

    const { code, out } = await desk.review();

    expect(code).toBe(0);
    expect(out).toContain(
      "No findings, read 1 of 1 files.\n1 finding was not verified: the review reached",
    );
  });

  test("a second agent that only reads used up its share, and the next finding is verified all the same", async () => {
    const reads = (input: number): StubStep => ({
      kind: "answer",
      parts: [{ tool: "read_file", input: { path: "src/price.ts" } }],
      tokens: { input, output: 10 },
    });
    const desk = await deskWith([
      findings(DIVISION, OTHER),
      reads(10),
      // More than half of what is left for two findings.
      reads(400_000),
      reads(10),
      reads(10),
      verdict("confirmed"),
    ]);

    const ended = await desk.review();

    expect(ended.code).toBe(0);
    expect(ended.out).toContain(
      "1 finding was not verified: the review reached its limit of $3.00. The second agent used its share of that for reading and never answered.\n",
    );
    expect(kindsIn(recordNamedIn(ended).record)).toMatchObject({
      findings: [
        {
          kind: "not verified",
          because: { kind: "stopped", by: "money", onlyRead: true },
        },
        { kind: "confirmed" },
      ],
    });
    expect(desk.run.requests()).toHaveLength(6);
  });

  test("the limit was reached before anything was verified", async () => {
    const costly = {
      ...findings(DIVISION),
      tokens: { input: 800_000, output: 0 },
    };
    const desk = await deskWith([costly, verdict("confirmed")]);

    const { code, err } = await desk.review();

    expect(code).toBe(1);
    expect(err).toContain(
      "The review did not happen: it reached its limit of $3.00.",
    );
    expect(err).toContain("1 finding was proposed, and 1 not verified.");
    expect(desk.run.requests()).toHaveLength(1);
  });

  const closed: readonly (readonly [string, StubStep, string])[] = [
    [
      "the money is spent",
      { kind: "error", status: 402 },
      "the money for the model is spent.",
    ],
    [
      "the pass is closed",
      { kind: "error", status: 403 },
      "the other side did not accept the token.",
    ],
    [
      "ARCH-PAUSE-PASSED-ON: the model asks for a pause longer than the run",
      PAUSE_OF_AN_HOUR,
      "the model gets too many requests.",
    ],
  ];
  test.each(closed)(
    "%s: not one more request is sent",
    async (_name, step, why) => {
      const desk = await deskWith([
        findings(DIVISION, OTHER, THIRD),
        verdict("confirmed"),
        step,
        verdict("confirmed"),
      ]);

      const { code, out } = await desk.review();

      expect(code).toBe(0);
      expect(out).toContain(DIVISION.problem);
      expect(out).toContain(`2 findings were not verified: ${why}\n`);
      expect(desk.run.requests()).toHaveLength(3);
    },
  );

  test.skipIf(!inject("hearsCtrlC"))(
    "Ctrl+C ends the review, even when a finding is confirmed already (not where the tests were told to ignore it)",
    async () => {
      const desk = await deskWith([
        findings(DIVISION, OTHER, THIRD),
        verdict("confirmed"),
        { kind: "nothing", then: "silence" },
      ]);
      const { process: running, ended } = desk.start();
      await vi.waitFor(
        () => expect(desk.run.requests()).toHaveLength(3),
        PATIENCE_MS,
      );

      await pressCtrlC(running);

      const end = await ended;
      expect(end).toMatchObject({ code: 1, out: "" });
      expect(end.err).toContain("The review did not happen: it was stopped.");
      expect(end.err).toContain(
        "3 findings were proposed, and 2 not verified.",
      );
      expect(desk.run.requests()).toHaveLength(3);
      expect(recordNamedIn(end).record).toMatchObject({
        outcome: { kind: "stopped", by: "cancelled" },
        // What the record says was shown is what a person saw.
        selection: { shown: [], leftOut: [] },
      });
    },
  );
});
