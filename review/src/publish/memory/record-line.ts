import { deflateRawSync, inflateRawSync } from "node:zlib";
import type { Key } from "../../access/access.ts";
import type { UntrustedText } from "../../finding/untrusted.ts";
import { COMMIT, type PullRequestPlace } from "../../host/code-host.ts";
import { COUNT, SELECTED } from "../../record/read.ts";
import {
  listOf,
  objectOf,
  orNull,
  parseJson,
  TEXT,
  type Check,
} from "../../shape/shape.ts";
import { LINK } from "../links.ts";
import type { Memory, Shown } from "./shown.ts";

/** Nobody sees it on the page. There is no `-` in it, so nothing ends it too early. */
const LINE = /^<!-- vizzori: shown ([\w+/=]+) ([\w+/=]+) -->$/;

/** About half of what a host takes. The other half is for people. */
const MAX_LENGTH = 30_000;

/**
 * How much of each text is kept. The next one is tried when all of it together is too long. With the
 * last words go the links and the marks of the lines.
 */
const MAX_TEXT = [2_000, 500, 100, 0];

/** Proves that a line was written with our key, for this pull request. */
export type Sign = (text: string) => string;

/**
 * Whoever may write to the repository may change our message. Without the key nobody can change the
 * record in it unnoticed, and a good one of another pull request does not fit here.
 */
export function signerFor(key: Key, { code, number }: PullRequestPlace): Sign {
  return (text) => key.sign(JSON.stringify([code.url, number, text]));
}

/** Nothing when there is too much to remember, although all words were left out. */
export function writeRecordLine(
  memory: Memory,
  sign: Sign,
): string | undefined {
  for (const most of MAX_TEXT) {
    const shown = memory.shown.map((one) => shortened(one, most));
    const text = deflateRawSync(
      JSON.stringify({ format: 3, ...memory, shown }),
    ).toString("base64");
    if (text.length <= MAX_LENGTH)
      return `<!-- vizzori: shown ${text} ${sign(text)} -->`;
  }
  return undefined;
}

/** Nothing when the line is not ours, or not as we wrote it. */
export function readRecordLine(line: string, sign: Sign): Memory | undefined {
  const [, text = "", signature] = LINE.exec(line) ?? [];
  // First of all: what a stranger wrote is not even unpacked.
  if (signature !== sign(text)) return undefined;
  const memory = parseJson(
    inflateRawSync(Buffer.from(text, "base64")).toString("utf8"),
  );
  if (!MEMORY.holds(memory)) return undefined;
  const { beganAt, shown } = memory;
  return { beganAt, shown };
}

function shortened(shown: Shown, most: number): Shown {
  const { finding } = shown;
  const text = ({ untrusted }: UntrustedText): UntrustedText => ({
    untrusted:
      untrusted.length <= most
        ? untrusted
        : `${untrusted.slice(0, most).toWellFormed()}…`,
  });
  return {
    ...shown,
    links: most === 0 ? [] : shown.links,
    marks: most === 0 ? [] : shown.marks,
    finding: {
      ...finding,
      problem: text(finding.problem),
      failure: text(finding.failure),
      consequence: text(finding.consequence),
    },
  };
}

const MEMORY: Check<Memory> = objectOf<Memory & { readonly format: 3 }>({
  format: { called: "3", holds: (value): value is 3 => value === 3 },
  beganAt: COUNT,
  shown: listOf(
    objectOf<Shown>({
      identity: TEXT,
      marks: listOf(TEXT),
      first: COMMIT,
      last: COMMIT,
      finding: SELECTED,
      links: listOf(orNull(LINK)),
    }),
  ),
});
