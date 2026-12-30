import { expect, test } from "vitest";
import {
  readRecordLine,
  writeRecordLine,
} from "../../src/publish/memory/record-line.ts";
import type { Memory } from "../../src/publish/memory/shown.ts";
import { isCommitSha, type CommitSha } from "../../src/git/commit.ts";
import { createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";

const hash = (text: string): string =>
  createHash("sha256").update(text).digest("hex");
const sign = (text: string): string => hash(`ours ${text}`);

function commit(number: number): CommitSha {
  const name = hash(`commit ${number}`).slice(0, 40);
  if (!isCommitSha(name)) throw new Error("no name of a commit");
  return name;
}

function memoryIn(line: string): Memory {
  const read = readRecordLine(line, sign);
  if (read === undefined || read === "of another version")
    throw new Error("the line cannot be read");
  return read;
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
    looks: [{ reviewer: "bugs", commit: commit(1), beganAt: 1 }],
    result: "told",
    comment: "c0",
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
        by: ["bugs"],
        missed: false,
        brought: 1_766_000_000_000,
        told: false,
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
    expect(readRecordLine(writeRecordLine(memory, sign).line, sign)).toEqual(
      memory,
    );
});

test("ARCH-FINDING-IDENTITY: however many there are, words go and no finding does", () => {
  for (const findings of [20, 60, 150]) {
    const memory = memoryOf(findings, 300);

    const { line, forgotten } = writeRecordLine(memory, sign);

    expect(line.length).toBeLessThan(30_200);
    expect(forgotten).toBe(0);
    const read = memoryIn(line);
    expect(read.shown.map(({ identity }) => identity)).toEqual(
      memory.shown.map(({ identity }) => identity),
    );
    // Links and marks go together with the last words: without them, the finding is still known.
    expect(read.shown[0]?.links).toEqual(findings === 150 ? [] : [linkTo(0)]);
    expect(read.shown[0]?.marks).toHaveLength(findings === 150 ? 0 : 2);
    // As many words as there is room for.
    expect(read.shown[0]?.finding.problem.untrusted).toMatch(
      findings === 150 ? /^…$/ : /^\w{7} .*…$/,
    );
  }
});

test("ARCH-FINDING-IDENTITY: with more findings than there is room for, those not found again go first", () => {
  const { beganAt, shown } = memoryOf(2_000, 0);
  // Every second one is not found any more.
  const memory: Memory = {
    beganAt,
    looks: [],
    result: "told",
    comment: "c0",
    shown: shown.map((one, at) => ({ ...one, missed: at % 2 === 1 })),
  };

  const { line, forgotten } = writeRecordLine(memory, sign);

  expect(line.length).toBeLessThan(30_200);
  const left = memoryIn(line).shown;
  expect(forgotten).toBeGreaterThan(1_000);
  expect(left).toHaveLength(2_000 - forgotten);
  expect(left.some(({ missed }) => missed)).toBe(false);
  // The oldest went first.
  expect(left.at(-1)?.identity).toBe(shown.at(-2)?.identity);
});

test("ARCH-FINDING-IDENTITY: of a finding that is not found again only its place takes room", () => {
  const { beganAt, shown } = memoryOf(1, 40);

  const { line } = writeRecordLine(
    {
      beganAt,
      looks: [],
      result: "told",
      comment: "c0",
      shown: shown.map((one) => ({ ...one, missed: true })),
    },
    sign,
  );

  const [one] = memoryIn(line).shown;
  expect(one?.finding.problem.untrusted).toBe("…");
  expect(one?.links).toEqual([linkTo(0)]);
});

test("REVIEW-INCREMENTAL: an update reads what the version before it wrote, and accuses nobody", () => {
  const { beganAt, shown } = memoryOf(2, 5);
  const before = shown.map((one) => ({
    ...one,
    by: undefined,
    missed: undefined,
    brought: undefined,
    told: undefined,
  }));
  const written = (fields: object): string => {
    const text = deflateRawSync(JSON.stringify(fields)).toString("base64");
    return `<!-- vizzori: shown ${text} ${sign(text)} -->`;
  };

  expect(
    readRecordLine(written({ format: 3, beganAt, shown: before }), sign),
  ).toEqual({
    beganAt,
    looks: [],
    result: "told",
    comment: "",
    shown: shown.map((one) => ({ ...one, by: [], brought: 0, told: true })),
  });
  expect(readRecordLine(written({ format: 9, beganAt }), sign)).toBe(
    "of another version",
  );
  // Of our own version, and not as we write it.
  expect(readRecordLine(written({ format: 4, beganAt }), sign)).toBeUndefined();
});

test("REVIEW-MESSAGE: a line with another signature is not read", () => {
  const line = writeRecordLine(memoryOf(1, 5), sign).line;

  for (const one of [
    writeRecordLine(memoryOf(1, 5), (text) => hash(text)).line,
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
    const { line } = writeRecordLine(
      {
        beganAt: 1,
        looks: [],
        result: "told",
        comment: "c0",
        shown: [{ ...one, links: [link] }],
      },
      sign,
    );
    expect(readRecordLine(line, sign)).toBeUndefined();
  }
});
