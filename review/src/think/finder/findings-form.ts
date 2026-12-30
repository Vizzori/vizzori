import {
  KINDS,
  LEVELS,
  SIDES,
  type Level,
  type Place,
  type Proposal,
} from "../../finding/finding.ts";
import { missingOf, NEEDS, type Missing } from "../../finding/missing.ts";
import {
  listOf,
  maybe,
  objectOf,
  oneOf,
  TEXT,
  WHOLE_NUMBER,
  type Check,
  type Shape,
} from "../../shape/shape.ts";
import type { AnswerSchema } from "../../model/question.ts";
import { readAnswer, type AnswerForm } from "../answer-form.ts";

/** What a reviewer answers. Nobody has checked the proposals yet. */
export interface ReviewerAnswer {
  readonly proposals: readonly Proposal[];
  readonly missing: readonly Missing[];
}

/** A finding as the model writes it. */
interface Written {
  readonly path: string;
  readonly side: Place["side"];
  readonly from_line: number;
  readonly to_line: number;
  readonly kind: string;
  readonly problem: string;
  readonly failure: string | null;
  readonly consequence: string;
  readonly severity: Level;
  readonly confidence: Level;
}

/**
 * What the model is told about each field. The order matters: a list tends to end after its first
 * item when an item ends with a long text, so the short fields come last.
 */
const PROPERTIES: Readonly<Record<keyof Written, object>> = {
  path: {
    type: "string",
    description: "The file, exactly as its heading in the change names it.",
  },
  side: {
    type: "string",
    enum: SIDES,
    description: "old for lines marked with -, new for all others.",
  },
  from_line: {
    type: "integer",
    description: "The first line, by its number in the change.",
  },
  to_line: {
    type: "integer",
    description: "The last line. The same as from_line for one line.",
  },
  kind: {
    type: "string",
    enum: [...KINDS, "other"],
    description: "other when none of the kinds fits.",
  },
  problem: {
    type: "string",
    description: "What is wrong, in one or two sentences.",
  },
  failure: {
    type: ["string", "null"],
    description:
      "The concrete input or state that leads to wrong behaviour. null when you cannot name one.",
  },
  consequence: {
    type: "string",
    description: "What follows for whoever uses the program.",
  },
  severity: { type: "string", enum: LEVELS },
  confidence: {
    type: "string",
    enum: LEVELS,
    description: "How sure you are that the code fails in this way.",
  },
};

interface WrittenNeed {
  readonly why: string;
  readonly path: string | null;
  readonly what: string;
}

const NEED_PROPERTIES: Readonly<Record<keyof WrittenNeed, object>> = {
  why: {
    type: "string",
    description:
      "What you could not judge without it, in one or two sentences.",
  },
  path: {
    type: ["string", "null"],
    description:
      "The file it is about, from the root of the repository. null when it is not about one file.",
  },
  what: {
    type: "string",
    enum: NEEDS,
    description: `file: a file, or lines of it, that you did not get to read.
previous-version: what was changed before. With a path: the last change of that file before this one. Without: what this change looked like before its newest commits.
intent: what the change is meant to do.
run: something has to be run to know, such as a test.
whole-repository: reading it piece by piece is not enough.
other-repository: the answer lies in another repository.
other: none of these.`,
  },
};

const object = (
  properties: Readonly<Record<string, object>>,
): AnswerSchema => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const TEXT_OR_NULL: Check<string | null> = {
  called: "text or null",
  holds: (value): value is string | null => value === null || TEXT.holds(value),
};

interface Answered {
  readonly findings: readonly Written[];
  readonly missing: readonly WrittenNeed[] | undefined;
}

const ANSWER: Shape<Answered> = {
  findings: listOf(
    objectOf<Written>({
      path: TEXT,
      side: oneOf(SIDES),
      from_line: WHOLE_NUMBER,
      to_line: WHOLE_NUMBER,
      // Any word. One we do not know drops the finding, and the others stay.
      kind: TEXT,
      problem: TEXT,
      failure: TEXT_OR_NULL,
      consequence: TEXT,
      severity: oneOf(LEVELS),
      confidence: oneOf(LEVELS),
    }),
  ),
  // The schema wants it. Findings are not thrown away because a model forgot it all the same.
  missing: maybe(
    listOf(
      objectOf<WrittenNeed>({
        why: TEXT,
        path: TEXT_OR_NULL,
        // Any word. One we do not know becomes `other`.
        what: TEXT,
      }),
    ),
  ),
};

export const FINDINGS_FORM: AnswerForm<ReviewerAnswer> = {
  schema: object({
    findings: { type: "array", items: object(PROPERTIES) },
    missing: { type: "array", items: object(NEED_PROPERTIES) },
  }),
  read(text) {
    const read = readAnswer(text, ANSWER, WORDS);
    if (!read.ok) return read;
    const { findings, missing = [] } = read.value;
    return {
      ok: true,
      value: {
        proposals: findings.map(proposalOf),
        missing: missing.map(({ what, path, why }) =>
          missingOf(what, path, why),
        ),
      },
    };
  },
};

const WORDS: readonly string[] = [
  "side",
  "kind",
  "severity",
  "confidence",
  "what",
];

function proposalOf(written: Written): Proposal {
  const { path, side, kind, severity, confidence, failure } = written;
  return {
    place: { path, side, from: written.from_line, to: written.to_line },
    kind,
    severity,
    confidence,
    problem: { untrusted: written.problem },
    failure: failure === null ? undefined : { untrusted: failure },
    consequence: { untrusted: written.consequence },
  };
}
