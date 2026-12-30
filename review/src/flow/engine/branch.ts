import type { Fact, Item, Step } from "../flow.ts";
import type { Because, Entry, Outcome, Run, WhyNot } from "../journal.ts";
import { canPass } from "./reading.ts";
import { factsOf, ruleFor, type Standing } from "../rules.ts";

/** So often in a row a run may be lost in one try of the task. Then it counts as failed there. */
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
  | {
      readonly state: "over";
      readonly end: "ok" | "partial" | "failed";
      /** It failed for a reason that can pass, so another try may help. */
      readonly passes: boolean;
    };

/** When an end that a branch came to is not the last word. */
export interface Round {
  /** What is behind this place in the journal belongs to it. */
  readonly since: number;
  /** Begins it once more, also when it had ended well: what it works with is new. */
  readonly anew: "another try" | "stopped" | undefined;
}

export type Reacted = Extract<Entry, { kind: "reacted" }>;

interface Tried {
  readonly run: Run;
  readonly because: Because;
  /** Where it was planned in the journal. */
  readonly at: number;
  readonly outcome: Outcome | undefined;
  readonly reacted: readonly Reacted[];
}

export function standingOf(
  step: Step,
  part: Item | undefined,
  entries: readonly Entry[],
  { since, anew }: Round,
): Branch {
  const tries = triesIn(step.id, part?.item, entries);
  const last = tries.at(-1);
  /** But when there was a result already, nothing is done again for a better one. */
  const held = (why: WhyNot, at: number): boolean =>
    why === "failed runs hold its money" &&
    !usable(tries.filter((one) => one.at < at));
  const given = entries.flatMap((entry, at) => {
    if (
      entry.kind !== "not started" ||
      entry.step !== step.id ||
      (entry.item !== undefined && entry.item !== part?.item)
    )
      return [];
    const passes = held(entry.why, at);
    // What kept it from starting may be another one in this try.
    const old = passes || entry.why === "a step before it failed";
    return at <= since && old ? [] : [{ passes }];
  });
  // What an earlier run brought stays, also when the next one never began.
  if (given.length > 0)
    return {
      state: "over",
      end: usable(tries) ? "partial" : "failed",
      passes: given.some(({ passes }) => passes),
    };
  const stands = standingBy(step, part, tries);
  if (last === undefined || last.at > since) return stands;
  // It was to follow the run before it at once, and there was no money for it then.
  if (stands.state === "waits") return { ...stands, because: "another try" };
  if (stands.state !== "over" || endsTheCore(tries)) return stands;
  const because = anew ?? (stands.passes ? "another try" : undefined);
  return because === undefined
    ? stands
    : { state: "waits", number: last.run.number + 1, after: last.run, because };
}

/** Where it stands by its own runs. */
function standingBy(
  step: Step,
  part: Item | undefined,
  tries: readonly Tried[],
): Branch {
  const last = tries.at(-1);
  if (last === undefined)
    return { state: "waits", number: 1, after: undefined, because: "flow" };
  const { run, outcome } = last;
  if (outcome === undefined) return { state: "under way", run };
  if (outcome.status === "cancelled") return over("partial");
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
        return over("partial");
      case "go-on":
        end = "partial";
        break;
      case "record":
        break;
    }
  }
  return over(end);

  function over(well: "ok" | "partial"): Branch {
    return {
      state: "over",
      end: usable(tries) ? well : "failed",
      passes: mayPass(tries),
    };
  }

  /** Only forward: each reaction of a list is used once in a branch, and the end stays the end. */
  function placeIn(rule: Standing["rule"]): number {
    if (lostInARow(tries) >= LOSSES) return rule.do.length - 1;
    const used = tries
      .flatMap((one) => one.reacted)
      .filter((one) => ruleFor(step, one).rule === rule)
      .map((one) => (one.do === "repeat" ? one.place + 1 : one.place));
    return Math.min(Math.max(0, ...used), rule.do.length - 1);
  }
}

/** The runs of one branch, in their order, each with its end and what followed. */
function triesIn(
  step: string,
  item: string | undefined,
  entries: readonly Entry[],
): readonly Tried[] {
  const here = (run: Run) => run.step === step && run.item === item;
  return entries.flatMap((planned, at): Tried[] => {
    if (planned.kind !== "planned" || !here(planned.run)) return [];
    const { run, because } = planned;
    const same = (other: Run) => here(other) && other.number === run.number;
    const ended = entries.find(
      (entry) => entry.kind === "ended" && same(entry.run),
    );
    return [
      {
        run,
        because,
        at,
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

/**
 * Nobody answered, or the run was lost again and again, and in this try nothing came of it. All else
 * stays the same however often it is tried.
 */
function mayPass(tries: readonly Tried[]): boolean {
  const own = inThisTry(tries);
  return !usable(own) && canPass(own.at(-1)?.outcome) && !endsTheCore(tries);
}

/**
 * Whether the last runs were each there when the core was started again, so many times that they may be
 * what ends it. Then nothing begins one more: no rule, no later try, and not that its work is new.
 */
function endsTheCore(tries: readonly Tried[]): boolean {
  const last = inThisTry(tries).slice(-LOSSES);
  return (
    last.length === LOSSES &&
    last.every(({ outcome }) => outcome?.status === "lost" && outcome.by)
  );
}

/** Counted anew in each try of the task. */
function lostInARow(tries: readonly Tried[]): number {
  const own = inThisTry(tries);
  const kept = own.findLastIndex(({ outcome }) => outcome?.status !== "lost");
  return own.length - 1 - kept;
}

function inThisTry(tries: readonly Tried[]): readonly Tried[] {
  const begins = tries.findLastIndex(
    ({ because }) => because === "another try",
  );
  return tries.slice(Math.max(0, begins));
}
