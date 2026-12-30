import { standingOf, type Branch, type Round } from "./branch.ts";
import { freeFor, limitOf, mostFor } from "./money.ts";
import {
  cameOf,
  endOf,
  handedBy,
  hasNoPrice,
  heldIn,
  isLate,
  originOf,
  stopIn,
  termsOf,
  tryIn,
  underWay,
} from "./reading.ts";
import { lackOf, whyNot } from "./why-not.ts";
import type { Flow, Item, Step } from "../flow.ts";
import {
  nameOf,
  type Entry,
  type Outcome,
  type Run,
  type Stopped,
  type Terms,
  type WhyNot,
} from "../journal.ts";

/** Something the core hears from outside. */
export type Happened =
  | { readonly kind: "ended"; readonly run: Run; readonly outcome: Outcome }
  /** A run that was given up answered after all. */
  | { readonly kind: "late"; readonly run: Run }
  /** What a run cost that had ended without a price. Undefined when nobody can say it. */
  | {
      readonly kind: "priced";
      readonly run: Run;
      readonly microDollars: number | undefined;
    }
  /** The pause before another try is over. */
  | { readonly kind: "due" }
  /** The time of the task is used up. */
  | { readonly kind: "out of time" }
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
  const closed = journal.some(({ kind }) => kind === "closed");
  // What a run cost may be known only after the end of the task, and the money of the day follows it.
  if (closed && happened.kind !== "priced") return undefined;
  const stopped = stopIn(journal);
  if (happened.kind === "stop")
    return stopped ? undefined : { kind: "stopped", stopped: happened.stopped };
  if (happened.kind === "out of time")
    return stopped || isLate(journal) ? undefined : { kind: "out of time" };
  if (happened.kind === "due") {
    const { waits } = tryIn(journal);
    // What the runs before it cost may be what pays for it.
    return waits && !stopped && heldIn(journal).length === 0
      ? { kind: "another try", number: waits.next }
      : undefined;
  }
  const { run } = happened;
  if (happened.kind === "priced")
    return hasNoPrice(run, journal)
      ? { kind: "priced", run, microDollars: happened.microDollars }
      : undefined;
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

interface Over {
  readonly over: StepEnd;
  /** Something in it failed for a reason that can pass. */
  readonly passes: boolean;
  /** It brought something in this try, so the programs after it have new work. */
  readonly renewed: boolean;
}

/** The one entry that comes next, or nothing while the core has to wait. */
function following(flow: Flow, journal: readonly Entry[]): Entry | undefined {
  if (journal.some(({ kind }) => kind === "closed")) return undefined;
  const stopped = stopIn(journal);
  const terms = termsOf(journal);
  // Looked at before the first step: what cannot reach its end must not spend on its beginning.
  const unfit = flow.steps.some((step) => lackOf(step, terms) !== undefined);
  const now = tryIn(journal);
  const pauseMs = terms.pausesMs[now.number - 1];
  const again: Entry | undefined =
    stopped || now.waits || pauseMs === undefined
      ? undefined
      : { kind: "waits", next: now.number + 1, pauseMs };
  let sofar: Over = { over: "ok", passes: false, renewed: false };
  for (const [at, step] of flow.steps.entries()) {
    // Said before the message is written, so that the message can say it, too.
    if (step.always && sofar.passes && again) return again;
    const why = whyNot(step, {
      failed: sofar.over === "failed",
      stopped,
      late: isLate(journal),
      lack: lackOf(step, terms),
      unfit,
    });
    const round = roundOf(step, sofar.renewed, journal);
    const found = inStep(at, flow, journal, { why, round });
    if (found === "waits") return undefined;
    if (!("over" in found)) return found;
    sofar = {
      over: worse(sofar.over, found.over),
      passes: sofar.passes || found.passes,
      renewed: sofar.renewed || found.renewed,
    };
  }
  if (sofar.passes && again) return again;
  if (now.waits && !stopped) return undefined;
  // Without the steps it began with, only its runs are left, and each of them has to end.
  if (underWay(journal).length > 0) return undefined;
  if (stopped) return { kind: "closed", end: "stopped" };
  return {
    kind: "closed",
    end: sofar.over,
    ...(sofar.passes ? { cause: "can pass" as const } : {}),
  };
}

/**
 * What an agent has finished is not done again. A program is, when there is something new for it: it
 * costs nothing. And what is always done is done in every try, because it tells about it.
 */
function roundOf(
  { by, always = false }: Step,
  renewed: boolean,
  journal: readonly Entry[],
): Round {
  const { since, waits } = tryIn(journal);
  const stopped = journal.findIndex(({ kind }) => kind === "stopped");
  // Whoever reads the message still expects another try.
  if (always && waits && stopped > journal.indexOf(waits))
    return { since: stopped, anew: "stopped" };
  const anew = always || (by !== "agent" && renewed);
  return { since, anew: anew && since > 0 ? "another try" : undefined };
}

/** What one step needs now: an entry, some patience, or nothing any more because it is over. */
function inStep(
  at: number,
  flow: Flow,
  journal: readonly Entry[],
  { why, round }: { readonly why: WhyNot | undefined; readonly round: Round },
): Entry | "waits" | Over {
  const step = flow.steps[at];
  if (step === undefined) throw new Error(`there is no step ${at}`);
  const terms = termsOf(journal);
  const branches = partsOf(step, terms, journal).map((part) => ({
    item: part?.item,
    branch: standingOf(step, part, journal, round),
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
      ? { over: "failed", passes: false, renewed: false }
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
    if (ends.includes(undefined)) return "waits";
    const { since } = tryIn(journal);
    return {
      over: endOfStep(ends),
      passes:
        branches.some(
          ({ branch }) => branch.state === "over" && branch.passes,
        ) && why !== "no time",
      renewed: journal.some(
        (entry, place) =>
          place > since &&
          entry.kind === "planned" &&
          entry.run.step === step.id &&
          cameOf(entry.run, journal) !== undefined,
      ),
    };
  }
  const { item, branch } = first;
  // A program begins anew with all there is now, and not with what it said before.
  const anew =
    step.by !== "agent" &&
    (branch.because === "another try" || branch.because === "stopped");
  const from = originOf(anew ? undefined : branch.after, before, journal);
  if (why !== undefined) {
    const none = !journal.some(
      (entry) => entry.kind === "planned" && entry.run.step === step.id,
    );
    return { ...no, item: none ? undefined : item, from, why };
  }
  const busy = underWay(journal).length;
  if (busy >= terms.atOnce) return "waits";
  const limit = limitOf({ step: step.id, item }, terms);
  const needs = limit.microDollars;
  const most = mostFor(at, flow, terms);
  // Waiting does not help, and the others need not wait for it.
  if (needs > 0 && needs > most)
    return { ...no, item, from, why: "no money", money: { needs, most } };
  if (needs > 0 && needs > freeFor(at, flow, journal)) {
    // Most runs cost less than was set aside for them, so what is under way may still make room.
    if (busy > 0) return "waits";
    const held = needs <= freeFor(at, flow, journal, "hoped");
    return {
      ...no,
      item,
      from,
      why: held ? "failed runs hold its money" : "no money",
    };
  }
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
