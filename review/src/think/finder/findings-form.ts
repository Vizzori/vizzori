import {
  KINDS,
  LEVELS,
  SIDES,
  type Level,
  type Place,
  type Proposal,
} from "../../finding/finding.ts";
import {
  fits,
  listOf,
  objectOf,
  oneOf,
  problemWith,
  TEXT,
  WHOLE_NUMBER,
  type Check,
  type Shape,
} from "../../shape/shape.ts";
import type { AnswerSchema } from "../../model/question.ts";
import type { AnswerForm } from "../conversation.ts";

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

const ANSWER: Shape<{ readonly findings: readonly Written[] }> = {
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
};

export const FINDINGS_FORM: AnswerForm<readonly Proposal[]> = {
  schema: object({ findings: { type: "array", items: object(PROPERTIES) } }),
  read(text) {
    const answer = parse(text);
    if (!fits(answer, ANSWER)) {
      const problem = problemWith(answer, ANSWER) ?? "it cannot be read";
      return { ok: false, problem: `no list of findings: ${problem}` };
    }
    return { ok: true, value: answer.findings.map(proposalOf) };
  },
};

const WORDS: readonly string[] = ["side", "kind", "severity", "confidence"];

/** Models up to 5.5 may write a word of a list with a capital letter, and the provider lets it by. */
function parse(text: string): unknown {
  try {
    return JSON.parse(text, (name, value: unknown) =>
      WORDS.includes(name) && typeof value === "string"
        ? value.toLowerCase()
        : value,
    );
  } catch {
    // Not JSON at all. No object is what the caller refuses.
    return undefined;
  }
}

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
