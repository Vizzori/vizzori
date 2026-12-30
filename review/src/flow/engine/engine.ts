import { standingOf, type Branch } from "./branch.ts";
import { freeFor, limitOf } from "./money.ts";
import {
  endOf,
  handedBy,
  originOf,
  stopIn,
  termsOf,
  underWay,
} from "./reading.ts";
import { lackOf, whyNot } from "./why-not.ts";
import type { Flow, Item, Step } from "../flow.ts";
import {
  nameOf,
  type Entry,
  type NotStarted,
  type Outcome,
  type Run,
  type Stopped,
  type Terms,
} from "../journal.ts";

/** Something the core hears from outside. */
export type Happened =
  | { readonly kind: "ended"; readonly run: Run; readonly outcome: Outcome }
  /** A run that was given up answered after all. */
  | { readonly kind: "late"; readonly run: Run }
  | { readonly kind: "stop"; readonly stopped: Stopped };

/**
 * What to write down now. The core writes it first, and then starts every run that is planned in it.
 * All of it follows from the journal, so after a crash the same call goes on where it broke off.
 */
export function next(
  flow: Flow,
  journal: readonly Entry[],
  happened?: Happened,
): readonly Entry[] {
  const entries = [...journal];
  const heard = happened && hear(entries, happened);
  if (heard) entries.push(heard);
  for (;;) {
    const entry = following(flow, entries);
    if (entry === undefined) return entries.slice(journal.length);
    entries.push(entry);
  }
}

/** Said twice is heard once. A run that another one has replaced is not heard at all. */
function hear(
  journal: readonly Entry[],
  happened: Happened,
): Entry | undefined {
  if (happened.kind === "stop")
    return journal.some(({ kind }) => kind === "stopped" || kind === "closed")
      ? undefined
      : { kind: "stopped", stopped: happened.stopped };
  const { run } = happened;
  const name = nameOf(run);
  const works = underWay(journal).some((one) => nameOf(one) === name);
  if (happened.kind === "ended")
    return works
      ? { kind: "ended", run, outcome: happened.outcome }
      : undefined;
  const said = journal.some(
    (entry) => entry.kind === "too late" && nameOf(entry.run) === name,
  );
  return works || said || endOf(run, journal) === undefined
    ? undefined
    : { kind: "too late", run };
}

type StepEnd = "ok" | "partial" | "failed";

/** The one entry that comes next, or nothing while the core has to wait. */
function following(flow: Flow, journal: readonly Entry[]): Entry | undefined {
  if (journal.some(({ kind }) => kind === "closed")) return undefined;
  const stopped = stopIn(journal);
  const terms = termsOf(journal);
  // Looked at before the first step: what cannot reach its end must not spend on its beginning.
  const unfit = flow.steps.some((step) => lackOf(step, terms) !== undefined);
  let end: StepEnd = "ok";
  for (const [at, step] of flow.steps.entries()) {
    const why = whyNot(step, {
      failed: end === "failed",
      stopped,
      lack: lackOf(step, terms),
      unfit,
    });
    const now = inStep(at, flow, journal, why);
    if (now === "waits") return undefined;
    if (typeof now === "object") return now;
    end = worse(end, now);
  }
  return { kind: "closed", end: stopped === undefined ? end : "stopped" };
}

/** What one step needs now: an entry, some patience, or nothing any more because it is over. */
function inStep(
  at: number,
  flow: Flow,
  journal: readonly Entry[],
  why: NotStarted["why"] | undefined,
): Entry | "waits" | StepEnd {
  const step = flow.steps[at];
  if (step === undefined) throw new Error(`there is no step ${at}`);
  const terms = termsOf(journal);
  const branches = partsOf(step, terms, journal).map((part) => ({
    item: part?.item,
    branch: standingOf(step, part, journal),
  }));
  const before = flow.steps.slice(0, at);
  const no = { kind: "not started", step: step.id } as const;
  // Nothing found is nothing to check. But where the settings name nobody, nothing was done.
  const nobody =
    lackOf(step, terms) ??
    (step.each && "list" in step.each ? "nobody is on" : undefined);
  if (branches.length === 0 && nobody !== undefined) {
    const said = journal.some(
      (entry) => entry.kind === "not started" && entry.step === step.id,
    );
    const from = originOf(undefined, before, journal);
    return said
      ? "failed"
      : { ...no, item: undefined, from, why: why ?? nobody };
  }
  for (const { branch } of branches)
    if (branch.state === "answered") return reactionTo(branch);

  const [first] = branches.flatMap(({ item, branch }) =>
    branch.state === "waits" ? [{ item, branch }] : [],
  );
  if (first === undefined) {
    const ends = branches.map(({ branch }) =>
      branch.state === "over" ? branch.end : undefined,
    );
    return ends.includes(undefined) ? "waits" : endOfStep(ends);
  }
  const { item, branch } = first;
  const from = originOf(branch.after, before, journal);
  if (why !== undefined) {
    const none = !journal.some(
      (entry) => entry.kind === "planned" && entry.run.step === step.id,
    );
    return { ...no, item: none ? undefined : item, from, why };
  }
  const busy = underWay(journal).length;
  if (busy >= terms.atOnce) return "waits";
  const limit = limitOf({ step: step.id, item }, terms);
  if (limit.microDollars > 0 && limit.microDollars > freeFor(at, flow, journal))
    // Most runs cost less than was set aside for them, so what is under way may still make room.
    return busy > 0 ? "waits" : { ...no, item, from, why: "no money" };
  const run = { step: step.id, item, number: branch.number };
  const { because } = branch;
  return { kind: "planned", run, from, because, limit };
}

function reactionTo({
  run,
  fact,
  standing: { rule, level },
  place,
}: Extract<Branch, { state: "answered" }>): Entry {
  const reaction = rule.do[place];
  if (reaction === undefined)
    throw new Error(`the rule for ${rule.when} has no place ${place}`);
  return { kind: "reacted", run, ...fact, rule: level, place, do: reaction };
}

/** The equal parts of a step. A step without any is one part without a name. */
function partsOf(
  { each }: Step,
  terms: Terms,
  journal: readonly Entry[],
): readonly (Item | undefined)[] {
  if (each === undefined) return [undefined];
  const items =
    "list" in each
      ? (terms.lists[each.list] ?? [])
      : handedBy(each.step, journal);
  // Two of one name would be one branch that is led twice.
  return [...new Map(items.map((item) => [item.item, item])).values()];
}

function endOfStep(ends: readonly (StepEnd | undefined)[]): StepEnd {
  if (ends.every((end) => end === "ok")) return "ok";
  return ends.every((end) => end === "failed") ? "failed" : "partial";
}

const WORSE: readonly StepEnd[] = ["ok", "partial", "failed"];

const worse = (one: StepEnd, other: StepEnd): StepEnd =>
  WORSE.indexOf(one) < WORSE.indexOf(other) ? other : one;
