import {
  LEVELS,
  SIDES,
  type Kind,
  type Level,
  type Place,
  type Proposal,
  type Unreadable,
} from "../../finding/finding.ts";
import { missingOf, NEEDS, type Missing } from "../../finding/missing.ts";
import {
  fits,
  oneOf,
  problemWith,
  TEXT,
  type Check,
  type Shape,
} from "../../shape/shape.ts";
import type { AnswerSchema } from "../../model/question.ts";
import { parseAnswer, type AnswerForm } from "../answer-form.ts";

/** What a reviewer answers. Nobody has checked the proposals yet. */
export interface ReviewerAnswer {
  readonly proposals: readonly Proposal[];
  /** Findings with a field nobody can read. The others of the same answer count. */
  readonly unreadable: readonly Unreadable[];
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
    description: "The first line, by its number in the change, from 1 on.",
  },
  to_line: {
    type: "integer",
    description: "The last line. The same as from_line for one line.",
  },
  kind: {
    type: "string",
    description:
      "What the finding is about. other when none of the kinds fits: such a finding is thrown away.",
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

const NUMBER: Check<number> = {
  called: "a whole number",
  holds: (value): value is number => Number.isSafeInteger(value),
};

const TEXT_OR_NULL: Check<string | null> = {
  called: "text or null",
  holds: (value): value is string | null => value === null || TEXT.holds(value),
};

const FINDING: Shape<Written> = {
  path: TEXT,
  side: oneOf(SIDES),
  // Any whole number. One that is no line of the diff drops the finding, and says so.
  from_line: NUMBER,
  to_line: NUMBER,
  // Any word. One we do not know drops the finding, and the others stay.
  kind: TEXT,
  problem: TEXT,
  failure: TEXT_OR_NULL,
  consequence: TEXT,
  severity: oneOf(LEVELS),
  confidence: oneOf(LEVELS),
};

const NEED: Shape<WrittenNeed> = {
  why: TEXT,
  path: TEXT_OR_NULL,
  // Any word. One we do not know becomes `other`.
  what: TEXT,
};

/** `kinds` are what this reviewer may report. The provider holds the model to them. */
export const findingsForm = (
  kinds: readonly Kind[],
): AnswerForm<ReviewerAnswer> => ({
  schema: object({
    findings: {
      type: "array",
      items: object({
        ...PROPERTIES,
        kind: { ...PROPERTIES.kind, enum: [...kinds, "other"] },
      }),
    },
    missing: { type: "array", items: object(NEED_PROPERTIES) },
  }),
  read(text) {
    const answer = parseAnswer(text, WORDS);
    const findings = fieldOf(answer, "findings");
    if (!Array.isArray(findings))
      return { ok: false, problem: "findings must be a list" };
    const read = findings.map((one: unknown) => readFinding(one));
    const proposals = read.flatMap((one) => (one.ok ? [one.proposal] : []));
    const unreadable = read.flatMap((one) => (one.ok ? [] : [one.unreadable]));
    const [first] = unreadable;
    // An answer like that was paid for. What is good in it stays, and nobody pays for it again.
    if (first !== undefined && proposals.length === 0)
      return {
        ok: false,
        problem: `no finding can be read: ${first.detail}`,
        onceMore: true,
      };
    // The schema wants it. Findings are not thrown away because a model forgot it all the same.
    const missing = fieldOf(answer, "missing");
    return {
      ok: true,
      value: {
        proposals,
        unreadable,
        missing: Array.isArray(missing) ? missing.map(needOf) : [],
      },
    };
  },
});

function readFinding(
  item: unknown,
):
  | { readonly ok: true; readonly proposal: Proposal }
  | { readonly ok: false; readonly unreadable: Unreadable } {
  const written = onlyFieldsOf(item, FINDING);
  if (fits(written, FINDING))
    return { ok: true, proposal: proposalOf(written) };
  const kind = fieldOf(item, "kind");
  return {
    ok: false,
    unreadable: {
      kind: typeof kind === "string" ? kind : undefined,
      detail: problemWith(written, FINDING) ?? "it cannot be read",
    },
  };
}

/** What a program cannot read stays for a person, as `other`. */
function needOf(item: unknown): Missing {
  const written = onlyFieldsOf(item, NEED);
  if (fits(written, NEED))
    return missingOf(written.what, written.path, written.why);
  const why = fieldOf(item, "why");
  return missingOf(
    "other",
    null,
    typeof why === "string"
      ? why
      : "The reviewer named it in a form nobody can read.",
  );
}

/** A field too many says nothing about the others. */
function onlyFieldsOf<T>(item: unknown, shape: Shape<T>): unknown {
  return typeof item === "object" && item !== null
    ? Object.fromEntries(
        Object.entries(item).filter(([name]) => Object.hasOwn(shape, name)),
      )
    : item;
}

const fieldOf = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null
    ? new Map<string, unknown>(Object.entries(value)).get(name)
    : undefined;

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
