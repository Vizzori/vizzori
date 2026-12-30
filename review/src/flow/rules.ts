import { CAUSES, type Fact, type Rule, type Step, type When } from "./flow.ts";
import type { Level, Outcome } from "./journal.ts";

/** What follows when neither the flow nor a person says anything else. */
const BY_ITSELF: Readonly<Record<When, Rule>> = {
  broke: { when: "broke", do: ["repeat", "fail"] },
  // At once it would only hear the same. The next try of the task comes after a wait.
  pause: { when: "pause", do: ["fail"] },
  refused: { when: "refused", do: ["fail"] },
  limit: { when: "limit", do: ["go-on"] },
  unreadable: { when: "unreadable", do: ["fail"] },
  missing: { when: "missing", do: ["go-on"] },
  unsure: { when: "unsure", do: ["record"] },
};

/**
 * What an answer says that has to be followed by something, in the order in which it is followed: how
 * the run ended, what was missing, what was judged. "Unsure, because I have not seen this file" is
 * first about the file.
 */
export function factsOf(
  step: Step,
  outcome: Outcome,
  kind: string | undefined,
): readonly Fact[] {
  switch (outcome.status) {
    case "cancelled":
      return [];
    case "lost":
      return [{ when: "broke", about: undefined }];
    case "failed":
      return [{ when: outcome.cause, about: outcome.about }];
    case "ok":
    case "partial": {
      const facts: Fact[] = [];
      if (outcome.status === "partial")
        facts.push({ when: outcome.cause, about: outcome.about });
      for (const about of new Set(outcome.missing))
        facts.push({ when: "missing", about });
      if (outcome.verdict === "unsure")
        facts.push({ when: "unsure", about: kind });
      return facts.filter(({ when }) => canSay(step).includes(when));
    }
  }
}

/** All that can come from a step and needs a rule. What a program does is judged by nobody. */
export function canSay({ by, judges = false }: Step): readonly When[] {
  return [
    ...CAUSES,
    ...(by === "agent" ? (["missing"] as const) : []),
    ...(judges ? (["unsure"] as const) : []),
  ];
}

export interface Standing {
  readonly rule: Rule;
  readonly level: Level;
}

/** The rule for one fact. One that names what it is about goes before one that does not. */
export function ruleFor(
  step: Step,
  { when, about }: Pick<Fact, "when" | "about">,
): Standing {
  const rules = rulesOf(step, when);
  const named = rules.find(
    ({ rule }) => about !== undefined && rule.about?.includes(about),
  );
  const found = named ?? rules.find(({ rule }) => rule.about === undefined);
  if (found === undefined) throw new Error(`nothing follows ${when}`);
  return found;
}

/** Every rule of a step about one thing, and the one that holds when nobody wrote any. */
export function rulesOf(step: Step, when: When): readonly Standing[] {
  const own = (step.rules ?? []).filter((rule) => rule.when === when);
  const written = own.map((rule) => ({ rule, level: "flow" as const }));
  return own.some(({ about }) => about === undefined)
    ? written
    : [...written, { rule: BY_ITSELF[when], level: "default" }];
}
