import { expect, test } from "vitest";
import {
  readRecordLine,
  writeRecordLine,
} from "../../src/publish/memory/record-line.ts";
import type { Memory } from "../../src/publish/memory/shown.ts";
import { isCommitSha, type CommitSha } from "../../src/git/commit.ts";
import { createHash } from "node:crypto";

const hash = (text: string): string =>
  createHash("sha256").update(text).digest("hex");
const sign = (text: string): string => hash(`ours ${text}`);

function commit(number: number): CommitSha {
  const name = hash(`commit ${number}`).slice(0, 40);
  if (!isCommitSha(name)) throw new Error("no name of a commit");
  return name;
}

const linkTo = (at: number): string =>
  `https://host.example/shop/till/blob/${commit(at + 1)}/src/${at}.ts#L1`;

/** Findings that have nothing in common, so that they take as much room as they can. */
function memoryOf(findings: number, words: number): Memory {
  const text = (what: string) => ({
    untrusted: Array.from({ length: words }, (_, at) =>
      hash(`${what} ${at}`).slice(0, 7),
    ).join(" "),
  });
  return {
    beganAt: 1_766_000_000_000,
    shown: Array.from({ length: findings }, (_, at) => {
      const place = {
        path: `src/${at}.ts`,
        side: "new",
        from: 1,
        to: 1,
      } as const;
      return {
        identity: hash(`finding ${at}`).slice(0, 32),
        marks: [hash(`line ${at}`).slice(0, 8), ""],
        first: commit(at),
        last: commit(at + 1),
        links: [linkTo(at)],
        finding: {
          place,
          alsoAt: [],
          kind: "correctness",
          severity: "high",
          confidence: "low",
          problem: text(`problem ${at}`),
          failure: text(`failure ${at}`),
          consequence: text(`consequence ${at}`),
        },
      };
    }),
  };
}

test("ARCH-FINDING-IDENTITY: what was shown is read as it was written", () => {
  for (const memory of [memoryOf(0, 0), memoryOf(5, 40)])
    expect(readRecordLine(writeRecordLine(memory, sign) ?? "", sign)).toEqual(
      memory,
    );
});

test("ARCH-FINDING-IDENTITY: however many there are, words go and no finding does", () => {
  for (const findings of [20, 60, 150]) {
    const memory = memoryOf(findings, 300);

    const line = writeRecordLine(memory, sign) ?? "";

    expect(line.length).toBeLessThan(30_200);
    const read = readRecordLine(line, sign);
    expect(read?.shown.map(({ identity }) => identity)).toEqual(
      memory.shown.map(({ identity }) => identity),
    );
    // Links and marks go together with the last words: without them, the finding is still known.
    expect(read?.shown[0]?.links).toEqual(findings === 150 ? [] : [linkTo(0)]);
    expect(read?.shown[0]?.marks).toHaveLength(findings === 150 ? 0 : 2);
    // As many words as there is room for.
    expect(read?.shown[0]?.finding.problem.untrusted).toMatch(
      findings === 150 ? /^…$/ : /^\w{7} .*…$/,
    );
  }
});

test("with more findings than there is room for, nothing is written", () => {
  expect(writeRecordLine(memoryOf(2_000, 0), sign)).toBeUndefined();
});

test("REVIEW-MESSAGE: a line with another signature is not read", () => {
  const line = writeRecordLine(memoryOf(1, 5), sign) ?? "";

  for (const one of [
    writeRecordLine(memoryOf(1, 5), (text) => hash(text)) ?? "",
    line.replace(/ \S+ -->$/, " -->"),
    `${line} `,
    ` ${line}`,
    "",
  ])
    expect(readRecordLine(one, sign)).toBeUndefined();
});

test("REVIEW-UNTRUSTED: what is no plain address does not come back as a link", () => {
  const [one] = memoryOf(1, 5).shown;
  if (one === undefined) throw new Error("nothing to change");
  for (const link of [
    "javascript:alert(1)",
    "https://host.example/a b",
    "https://host.example/) @somebody",
    "/logout",
  ]) {
    const line = writeRecordLine(
      { beganAt: 1, shown: [{ ...one, links: [link] }] },
      sign,
    );
    expect(readRecordLine(line ?? "", sign)).toBeUndefined();
  }
});
