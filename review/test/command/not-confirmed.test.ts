import { describe, expect, test } from "vitest";
import {
  deskWith,
  DIVISION,
  findings,
  recordNamedIn,
  verdict,
} from "./command.ts";

const SECURITY = { ...DIVISION, kind: "security", problem: "Anybody gets in." };
const DATA_LOSS = { ...DIVISION, kind: "data-loss", problem: "A row is lost." };

describe("REVIEW-VERIFIED: a finding about security or data loss does not vanish", () => {
  test("a security finding nobody confirmed leaves a line, and no more than that", async () => {
    const desk = await deskWith([findings(SECURITY), verdict("unsure")]);

    const ended = await desk.review();

    expect(ended.code).toBe(0);
    expect(ended.out).toContain(
      "No findings, read 1 of 1 files.\n1 security finding was not confirmed: 1 unsure. It is in the record.\n",
    );
    // It is not a defect, so nothing of what it claims is said, and it is not counted once more.
    expect(ended.out).not.toMatch(/Anybody gets in|price\.ts|only in the/);
    expect(recordNamedIn(ended).record).toMatchObject({
      findings: [
        {
          finding: {
            kind: "security",
            problem: { untrusted: "Anybody gets in." },
          },
          verification: { kind: "unsure" },
        },
      ],
    });
  });

  test("each of the two kinds has its line, however the findings failed", async () => {
    const desk = await deskWith([
      findings(DATA_LOSS, SECURITY, DIVISION, SECURITY, DIVISION),
      { kind: "refusal" },
      verdict("refuted"),
      verdict("confirmed"),
      verdict("unsure"),
      verdict("refuted"),
    ]);

    const { out } = await desk.review();

    expect(out).toContain(
      [
        "1 finding, read 1 of 1 files.",
        "A second agent read the code and confirmed it.",
        "1 finding was not verified: the model refused to answer. No other model was asked.",
        "2 security findings were not confirmed: 1 refuted, 1 unsure. They are in the record.",
        "1 data loss finding was not confirmed: 1 not verified. It is in the record.",
        "",
        "1. src/price.ts:2",
      ].join("\n"),
    );
    expect(out).toContain(
      "Not confirmed, and only in the record: 1 refuted.\n",
    );
  });

  test("one that the program dropped is named by its kind, and why", async () => {
    const { severity: _severity, ...unranked } = SECURITY;
    const far = { from_line: 99, to_line: 99 };
    const desk = await deskWith([
      findings(
        { ...SECURITY, ...far },
        { ...SECURITY, failure: null },
        unranked,
        { ...DATA_LOSS, ...far },
        { ...DIVISION, ...far },
      ),
    ]);

    const { out } = await desk.review();

    expect(out).toContain(
      [
        "No findings, read 1 of 1 files.",
        "3 security findings were dropped before the second agent saw them: 1 that nobody can read, 1 outside the diff, 1 that did not say how the code fails. They are in the record.",
        "1 data loss finding was dropped before the second agent saw it: 1 outside the diff. It is in the record.",
        "",
      ].join("\n"),
    );
    expect(out).toContain(
      "Dropped, and only in the record: 1 outside the diff.\n",
    );
    expect(out).not.toContain("Anybody gets in.");
  });

  test("a confirmed one is a finding like any other", async () => {
    const desk = await deskWith([findings(SECURITY), verdict("confirmed")]);

    const { out } = await desk.review();

    expect(out).toContain("Anybody gets in.");
    expect(out).not.toContain("not confirmed");
  });

  test("a review that did not happen says it, too", async () => {
    const desk = await deskWith([findings(SECURITY), { kind: "refusal" }]);

    const { code, err } = await desk.review();

    expect(code).toBe(1);
    expect(err).toContain(
      "1 finding was proposed, and 1 not verified.\n1 security finding was not confirmed: 1 not verified. It is in the record.\n",
    );
    expect(err).not.toContain("Anybody gets in.");
  });
});

test.each(["correctness", "error-handling", "concurrency"])(
  "a finding about %s that was not confirmed is only counted",
  async (kind) => {
    const desk = await deskWith([
      findings({ ...DIVISION, kind }),
      verdict("unsure"),
    ]);

    const { out } = await desk.review();

    expect(out).not.toContain("was not confirmed");
    expect(out).toContain("Not confirmed, and only in the record: 1 unsure.\n");
  },
);
