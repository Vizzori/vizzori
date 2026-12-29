import type { Each, Flow, Step, When } from "../flow.ts";
import type { Level } from "../journal.ts";
import { canSay, rulesOf } from "../rules.ts";

/** Where an answer leads: on to a step, to the same work once more, or to an end. */
export type Leads =
  | { readonly step: string }
  | { readonly do: "repeat" }
  | { readonly end: "go-on" | "record" | "fail" };

export interface AnswerDescription {
  readonly when: When | "ok" | "confirmed" | "refuted";
  readonly about?: readonly string[];
  readonly goes: readonly Leads[];
  /** `code` for what no setting changes. */
  readonly from: Level | "code";
}

export interface StepDescription {
  readonly id: string;
  readonly by: Step["by"];
  /** Whose results it works with. */
  readonly gets: readonly string[];
  readonly each?: Each;
  /** Nobody can remove or move it. */
  readonly fixed: true;
  /** What a person can choose about it, by the names of the settings. */
  readonly settings: readonly string[];
  readonly answers: readonly AnswerDescription[];
}

export interface Description {
  readonly flow: string;
  readonly version: number;
  readonly steps: readonly StepDescription[];
}

/**
 * The flow as whoever draws it needs it: with every answer a step can give, those nobody wrote a
 * rule for among them. The names are those of the journal, so both can be laid over each other.
 */
export function describe({ name, version, steps }: Flow): Description {
  return {
    flow: name,
    version,
    steps: steps.map((step, at) => {
      const before = steps[at - 1];
      return {
        id: step.id,
        by: step.by,
        gets: before === undefined ? [] : [before.id],
        ...(step.each === undefined ? {} : { each: step.each }),
        fixed: true,
        settings: step.settings ?? [],
        answers: answersOf(step, steps[at + 1]),
      };
    }),
  };
}

function answersOf(
  step: Step,
  after: Step | undefined,
): readonly AnswerDescription[] {
  const goes = after === undefined ? [] : [{ step: after.id }];
  const clear = step.judges
    ? (["confirmed", "refuted"] as const)
    : (["ok"] as const);
  return [
    ...clear.map((when) => ({ when, goes, from: "code" as const })),
    ...canSay(step).flatMap((when) =>
      rulesOf(step, when).map(({ rule, level }) => ({
        when,
        ...(rule.about === undefined ? {} : { about: rule.about }),
        goes: rule.do.map((one) =>
          one === "repeat" ? { do: one } : { end: one },
        ),
        from: level,
      })),
    ),
  ];
}
