import type { Fact, Item, Step } from "../flow.ts";
import type { Because, Entry, Outcome, Run } from "../journal.ts";
import { factsOf, ruleFor, type Standing } from "../rules.ts";

/** So often in a row a run may be lost. Then it counts as failed, and nothing starts it once more. */
const LOSSES = 3;

/** Where one of the equal parts of a step stands, by the journal alone. */
export type Branch =
  /** A run is to be planned. The first one of a branch grows out of an earlier step. */
  | {
      readonly state: "waits";
      readonly number: number;
      readonly after: Run | undefined;
      readonly because: Because;
    }
  | { readonly state: "under way"; readonly run: Run }
  /** The run has ended, and nobody has written down yet what follows. */
  | {
      readonly state: "answered";
      readonly run: Run;
      readonly fact: Fact;
      readonly standing: Standing;
      /** Which reaction of the rule it is. */
      readonly place: number;
    }
  | { readonly state: "over"; readonly end: "ok" | "partial" | "failed" };

export type Reacted = Extract<Entry, { kind: "reacted" }>;

interface Tried {
  readonly run: Run;
  readonly outcome: Outcome | undefined;
  readonly reacted: readonly Reacted[];
}

export function standingOf(
  step: Step,
  part: Item | undefined,
  entries: readonly Entry[],
): Branch {
  const tries = triesIn(step.id, part?.item, entries);
  const last = tries.at(-1);
  const given = entries.some(
    (entry) =>
      entry.kind === "not started" &&
      entry.step === step.id &&
      (entry.item === undefined || entry.item === part?.item),
  );
  // What an earlier run brought stays, also when the next one never began.
  if (given)
    return { state: "over", end: usable(tries) ? "partial" : "failed" };
  if (last === undefined)
    return { state: "waits", number: 1, after: undefined, because: "flow" };
  const { run, outcome } = last;
  if (outcome === undefined) return { state: "under way", run };
  if (outcome.status === "cancelled")
    return { state: "over", end: usable(tries) ? "partial" : "failed" };
  const again = { state: "waits", number: run.number + 1, after: run } as const;
  if (outcome.status === "lost" && lostInARow(tries) < LOSSES)
    return { ...again, because: "restart" };

  let end: "ok" | "partial" = outcome.status === "ok" ? "ok" : "partial";
  for (const [at, fact] of factsOf(step, outcome, part?.about).entries()) {
    const reacted = last.reacted[at];
    if (reacted === undefined) {
      const standing = ruleFor(step, fact);
      const place = placeIn(standing.rule);
      return { state: "answered", run, fact, standing, place };
    }
    switch (reacted.do) {
      case "repeat":
        return { ...again, because: fact.when };
      case "fail":
        return { state: "over", end: usable(tries) ? "partial" : "failed" };
      case "go-on":
        end = "partial";
        break;
      case "record":
        break;
    }
  }
  return {
    state: "over",
    end: usable(tries) ? end : "failed",
  };

  /** Only forward: each reaction of a list is used once in a branch, and the end stays the end. */
  function placeIn(rule: Standing["rule"]): number {
    if (lostInARow(tries) >= LOSSES) return rule.do.length - 1;
    const used = tries
      .flatMap((one) => one.reacted)
      .filter((one) => ruleFor(step, one).rule === rule && one.do === "repeat");
    return Math.min(used.length, rule.do.length - 1);
  }
}

/** The runs of one branch, in their order, each with its end and what followed. */
function triesIn(
  step: string,
  item: string | undefined,
  entries: readonly Entry[],
): readonly Tried[] {
  const here = (run: Run) => run.step === step && run.item === item;
  return entries.flatMap((planned): Tried[] => {
    if (planned.kind !== "planned" || !here(planned.run)) return [];
    const { run } = planned;
    const same = (other: Run) => here(other) && other.number === run.number;
    const ended = entries.find(
      (entry) => entry.kind === "ended" && same(entry.run),
    );
    return [
      {
        run,
        outcome: ended?.kind === "ended" ? ended.outcome : undefined,
        reacted: entries.filter(
          (entry): entry is Reacted =>
            entry.kind === "reacted" && same(entry.run),
        ),
      },
    ];
  });
}

/** Whether any of the runs brought something the next step can work with. */
const usable = (tries: readonly Tried[]): boolean =>
  tries.some(
    ({ outcome }) => outcome?.status === "ok" || outcome?.status === "partial",
  );

function lostInARow(tries: readonly Tried[]): number {
  const kept = tries.findLastIndex(({ outcome }) => outcome?.status !== "lost");
  return tries.length - 1 - kept;
}
