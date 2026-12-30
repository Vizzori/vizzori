import { deflateRawSync, inflateRawSync } from "node:zlib";
import type { Key } from "../../access/access.ts";
import type { UntrustedText } from "../../finding/untrusted.ts";
import { COMMIT, type PullRequestPlace } from "../../host/code-host.ts";
import { COUNT, SELECTED } from "../../record/read.ts";
import {
  atLeast,
  listOf,
  objectOf,
  oneOf,
  orNull,
  parseJson,
  TEXT,
  WHOLE_NUMBER,
  YES_OR_NO,
  type Shape,
} from "../../shape/shape.ts";
import { LINK } from "../links.ts";
import type { Memory, Shown } from "./shown.ts";

/** By this a line of ours is found. */
export const BEGIN = "<!-- vizzori: shown ";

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

export interface RecordLine {
  readonly line: string;
  /** Findings for which there was no room, although all words were left out. */
  readonly forgotten: number;
}

/** With too much to remember, words go first, and then findings: those nobody finds any more. */
export function writeRecordLine(memory: Memory, sign: Sign): RecordLine {
  for (const most of MAX_TEXT) {
    const line = lineOf(memory, most, sign);
    if (line !== undefined) return { line, forgotten: 0 };
  }
  const { shown } = memory;
  // Of each sort the oldest first, as they stand.
  const lessNeeded = [
    ...shown.filter(({ missed }) => missed),
    ...shown.filter(({ missed }) => !missed),
  ];
  let [forgotten, tooFew] = [shown.length, 0];
  let line = lineOf({ ...memory, shown: [] }, 0, sign) ?? "";
  while (forgotten - tooFew > 1) {
    const middle = Math.floor((forgotten + tooFew) / 2);
    const gone = new Set(lessNeeded.slice(0, middle));
    const rest = shown.filter((one) => !gone.has(one));
    const shorter = lineOf({ ...memory, shown: rest }, 0, sign);
    if (shorter === undefined) tooFew = middle;
    else [forgotten, line] = [middle, shorter];
  }
  return { line, forgotten };
}

/** Nothing when it is too long. */
function lineOf(memory: Memory, most: number, sign: Sign): string | undefined {
  const shown = memory.shown.map((one) => shortened(one, most));
  const text = deflateRawSync(
    JSON.stringify({ format: 4, ...memory, shown }),
  ).toString("base64");
  return text.length <= MAX_LENGTH
    ? `${BEGIN}${text} ${sign(text)} -->`
    : undefined;
}

/**
 * Nothing when the line is not ours, or not as we wrote it. A program that is updated finds lines of
 * the version before in every open pull request, so it reads that one, too.
 */
export function readRecordLine(
  line: string,
  sign: Sign,
): Memory | "of another version" | undefined {
  const [, text = "", signature] = LINE.exec(line) ?? [];
  // First of all: what a stranger wrote is not even unpacked.
  if (signature !== sign(text)) return undefined;
  const written = parseJson(
    inflateRawSync(Buffer.from(text, "base64")).toString("utf8"),
  );
  if (NOW.holds(written)) {
    const { format: _format, ...memory } = written;
    return memory;
  }
  if (BEFORE.holds(written)) {
    const { beganAt, shown } = written;
    return {
      beganAt,
      looks: [],
      // It did not say so. Nobody shall hear of what was done long ago.
      result: "told",
      comment: "",
      shown: shown.map((one) => ({
        ...one,
        by: [],
        missed: false,
        brought: 0,
        told: true,
      })),
    };
  }
  const { format } = FORMAT.holds(written) ? written : { format: 4 };
  return format === 3 || format === 4 ? undefined : "of another version";
}

/** Of one that is not found any more only its place is shown, so its words take no room. */
function shortened(shown: Shown, room: number): Shown {
  const { finding } = shown;
  const most = shown.missed ? 0 : room;
  const text = ({ untrusted }: UntrustedText): UntrustedText => ({
    untrusted:
      untrusted.length <= most
        ? untrusted
        : `${untrusted.slice(0, most).toWellFormed()}…`,
  });
  return {
    ...shown,
    links: room === 0 ? [] : shown.links,
    marks: room === 0 ? [] : shown.marks,
    finding: {
      ...finding,
      problem: text(finding.problem),
      failure: text(finding.failure),
      consequence: text(finding.consequence),
    },
  };
}

const FORMAT = atLeast({ format: WHOLE_NUMBER });

type ShownBefore = Omit<Shown, "by" | "missed" | "brought" | "told">;

const SHOWN_BEFORE: Shape<ShownBefore> = {
  identity: TEXT,
  marks: listOf(TEXT),
  first: COMMIT,
  last: COMMIT,
  finding: SELECTED,
  links: listOf(orNull(LINK)),
};

interface Written<Format, T> {
  readonly format: Format;
  readonly beganAt: number;
  readonly shown: readonly T[];
}

function memoryOf<const Format extends number, T>(
  format: Format,
  shown: Shape<T>,
): Shape<Written<Format, T>> {
  return {
    format: {
      called: String(format),
      holds: (value): value is Format => value === format,
    },
    beganAt: COUNT,
    shown: listOf(objectOf(shown)),
  };
}

const NOW = objectOf<Memory & Written<4, Shown>>({
  ...memoryOf<4, Shown>(4, {
    ...SHOWN_BEFORE,
    by: listOf(TEXT),
    missed: YES_OR_NO,
    brought: COUNT,
    told: YES_OR_NO,
  }),
  looks: listOf(objectOf({ reviewer: TEXT, commit: COMMIT, beganAt: COUNT })),
  result: oneOf(["none", "untold", "told"]),
  comment: TEXT,
});

/** It did not say which of them were missed, nor what people heard of. */
const BEFORE = objectOf(memoryOf<3, ShownBefore>(3, SHOWN_BEFORE));
