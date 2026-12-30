import { isDeepStrictEqual } from "node:util";
import { expect, test } from "vitest";
import { next } from "../../src/flow/engine/engine.ts";
import { heldIn, underWay } from "../../src/flow/engine/reading.ts";
import {
  CAUSES,
  MISSING,
  type Flow,
  type Rule,
  type Step,
} from "../../src/flow/flow.ts";
import {
  branchOf,
  nameOf,
  type Entry,
  type Handed,
  type Outcome,
  type Run,
  type Terms,
} from "../../src/flow/journal.ts";
import { play } from "../../src/flow/play.ts";

/** Numbers that look random and are the same each time, so that a failure can be repeated. */
type Dice = (sides: number) => number;

function diceFrom(seed: number): Dice {
  let state = seed;
  return (sides) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % sides;
  };
}

function oneOf<T>(dice: Dice, values: readonly T[]): T {
  const value = values[dice(values.length)];
  if (value === undefined) throw new Error("nothing to choose from");
  return value;
}

const KINDS = ["security", "correctness"] as const;

function anyRule(dice: Dice): Rule {
  const when = oneOf(dice, [...CAUSES, "missing", "unsure"] as const);
  const about = when === "missing" ? MISSING : KINDS;
  const end = oneOf(dice, ["go-on", "record", "fail"] as const);
  return {
    when,
    ...(dice(2) === 0 ? {} : { about: [oneOf(dice, about)] }),
    do: oneOf(dice, [
      [end],
      ["repeat", end],
      ["repeat", "repeat", end],
    ] as const),
  };
}

function anyFlow(dice: Dice): Flow {
  const steps = Array.from({ length: 1 + dice(4) }, (_, at): Step => {
    const before = dice(Math.max(1, at));
    return {
      id: `s${at}`,
      by: oneOf(dice, ["agent", "tool", "publish"] as const),
      ...(dice(3) === 0
        ? {}
        : { each: at === 0 ? { list: "parts" } : { step: `s${before}` } }),
      ...(dice(3) === 0 ? { keep: 2 + dice(4) } : {}),
      always: dice(4) === 0,
      judges: dice(2) === 0,
      rules: Array.from({ length: dice(5) }, () => anyRule(dice)),
    };
  });
  return { name: "any", version: 1, steps };
}

const anyTerms = (dice: Dice, { steps }: Flow): Terms => ({
  task: "T1",
  flow: { name: "any", version: 1 },
  microDollars: dice(2_000),
  timeMs: 1_000,
  microDollarsADay: 1_000_000,
  askCostMs: 1_000,
  pausesMs: [1_000, 2_000].slice(dice(3)),
  atOnce: 1 + dice(4),
  lists: {
    parts: ["a", "b", "c"].slice(dice(4)).map((item) => ({ item })),
  },
  limits: Object.fromEntries(
    steps.map(({ id }) => [id, { microDollars: dice(300), timeMs: 1_000 }]),
  ),
});

/** Anything at all, within the limit of the run. */
function anyEnd(dice: Dice, run: Run, { limits }: Terms): Outcome {
  const most = limits[run.step]?.microDollars ?? 0;
  const microDollars = dice(4) === 0 ? undefined : dice(most + 1);
  const cause = oneOf(dice, CAUSES);
  const status = dice(8);
  if (status === 0)
    return dice(2) === 0
      ? { status: "lost", microDollars }
      : { status: "lost", by: "a restart", microDollars };
  if (status === 1) return { status: "cancelled", microDollars };
  if (status < 4) return { status: "failed", cause, microDollars };
  const came = {
    microDollars,
    missing: dice(2) === 0 ? MISSING : [],
    verdict: oneOf(dice, ["confirmed", "refuted", "unsure"] as const),
    handed: ["x", "y"].slice(dice(3)).map((item): Handed => ({
      item,
      about: oneOf(dice, KINDS),
      from: [nameOf(run)],
    })),
  };
  return status < 6
    ? { status: "partial", cause, ...came }
    : { status: "ok", ...came };
}

/** Of the money of the task: what was spent, and what is set aside for what is under way. */
function counted(journal: readonly Entry[]): number {
  let sum = 0;
  const ends = new Map<string, Outcome>();
  const prices = new Map<string, number | undefined>();
  for (const entry of journal)
    if (entry.kind === "priced")
      prices.set(nameOf(entry.run), entry.microDollars);
  for (const entry of journal)
    if (entry.kind === "ended") ends.set(nameOf(entry.run), entry.outcome);
  for (const entry of journal)
    if (entry.kind === "planned")
      sum +=
        ends.get(nameOf(entry.run))?.microDollars ??
        prices.get(nameOf(entry.run)) ??
        entry.limit.microDollars;
  return sum;
}

const SEEDS = Array.from({ length: 1_500 }, (_, seed) => seed);

interface Finished {
  readonly journal: readonly Entry[];
  readonly problems: readonly string[];
}

/** Leads a made-up task, in which runs end in any order, and looks at it after each of them. */
function finish(dice: Dice, flow: Flow, terms: Terms): Finished {
  const problems = new Set<string>();
  /** In some tasks the core is started again and again. */
  const restless = dice(5) === 0;
  const journal: Entry[] = [{ kind: "begun", terms }];
  journal.push(...next(flow, journal));
  while (journal.at(-1)?.kind !== "closed") {
    const [held] = heldIn(journal);
    if (held && (dice(4) === 0 || underWay(journal).length === 0)) {
      const most = terms.limits[held.step]?.microDollars ?? 0;
      const microDollars = dice(3) === 0 ? undefined : dice(most + 1);
      const priced = { kind: "priced", run: held, microDollars } as const;
      journal.push(...next(flow, journal, priced));
      continue;
    }
    if (underWay(journal).length === 0) {
      const due = next(flow, journal, { kind: "due" });
      if (due.length === 0) break;
      journal.push(...due);
      continue;
    }
    if (counted(journal) > terms.microDollars) problems.add("too much money");
    if (underWay(journal).length > terms.atOnce) problems.add("too many runs");
    if (journal.length > 2_000) {
      problems.add("no end");
      break;
    }
    if (dice(30) === 0) {
      const stopped = { by: "a newer task" } as const;
      journal.push(...next(flow, journal, { kind: "stop", stopped }));
    }
    if (dice(30) === 0)
      journal.push(...next(flow, journal, { kind: "out of time" }));
    const run = oneOf(dice, underWay(journal));
    const outcome: Outcome =
      restless && dice(3) > 0
        ? { status: "lost", by: "a restart", microDollars: 0 }
        : anyEnd(dice, run, terms);
    const ended = { kind: "ended", run, outcome } as const;
    const more = next(flow, journal, ended);
    if (!isDeepStrictEqual(next(flow, journal, ended), more))
      problems.add("asked twice, it says something else");
    journal.push(...more);
  }
  if (journal.at(-1)?.kind !== "closed") problems.add("not closed");
  for (const run of heldIn(journal)) {
    const priced = { kind: "priced", run, microDollars: 0 } as const;
    if (!isDeepStrictEqual(next(flow, journal, priced), [priced]))
      problems.add("the price of a run is not heard after the end");
  }
  return { journal, problems: [...problems, ...problemsIn(flow, journal)] };
}

/** Each run is there once, and says why it is there and what it grew out of. */
function problemsIn(flow: Flow, journal: readonly Entry[]): readonly string[] {
  const problems: string[] = [];
  const before = new Set<string>();
  const places = new Map<string, number>();
  const stepOf = (id: string) => flow.steps.findIndex((one) => one.id === id);
  const losses = new Map<string, number>();
  /** By restarts alone. No new try takes these back. */
  const restarts = new Map<string, number>();
  let latest = -1;
  let stopped = false;
  for (const entry of journal) {
    if (entry.kind === "stopped") stopped = true;
    if (entry.kind === "reacted") {
      const { run, when, about, place } = entry;
      const list = `${branchOf(run)} ${when} ${about}`;
      if (place < (places.get(list) ?? 0)) problems.push(`${list} went back`);
      places.set(list, place);
    }
    if (entry.kind === "ended") {
      const branch = branchOf(entry.run);
      const lost = entry.outcome.status === "lost";
      losses.set(branch, lost ? (losses.get(branch) ?? 0) + 1 : 0);
      const again = lost && "by" in entry.outcome;
      restarts.set(branch, again ? (restarts.get(branch) ?? 0) + 1 : 0);
    }
    if (entry.kind !== "planned") continue;
    const { run, from, because } = entry;
    const name = nameOf(run);
    const wrong = (what: string) => problems.push(`${name} ${what}`);
    if (stopped) wrong("starts after the stop");
    if (before.has(name)) wrong("starts twice");
    if ((restarts.get(branchOf(run)) ?? 0) > 2) wrong("ends the core");
    if (because === "another try") {
      losses.set(branchOf(run), 0);
      restarts.set(branchOf(run), 0);
    }
    if ((losses.get(branchOf(run)) ?? 0) > 2) wrong("was lost three times");
    if (!from.every((one) => before.has(one))) wrong("grew out of nothing");
    if (run.number > 1) {
      const last = nameOf({ ...run, number: run.number - 1 });
      const anew = because === "another try" || because === "stopped";
      // A program that begins once more works with what is there now.
      if (anew && flow.steps[stepOf(run.step)]?.by !== "agent") {
        if (from.some((one) => one.startsWith(`${run.step}/`)))
          wrong("works with what it said before");
      } else if (from.join() !== last) wrong("does not follow the one before");
      if (because === "flow") wrong("has no reason");
    } else {
      if (because !== "flow") wrong("has a wrong reason");
      const later = latest !== -1 && latest < stepOf(run.step);
      if (later && from.length === 0) wrong("names nothing before it");
    }
    before.add(name);
    latest = Math.max(latest, stepOf(run.step));
  }
  return problems;
}

test("ARCH-CORE-ENGINE: every task ends and stays within its money, whatever the rules and the answers", () => {
  const problems: string[] = [];
  const ends = new Set<string>();
  for (const seed of SEEDS) {
    const dice = diceFrom(seed);
    const flow = anyFlow(dice);
    const done = finish(dice, flow, anyTerms(dice, flow));
    problems.push(...done.problems.map((one) => `seed ${seed}: ${one}`));
    const last = done.journal.at(-1);
    if (last?.kind === "closed") ends.add(last.end);
  }
  expect(problems).toEqual([]);
  // Made-up tasks that all end in the same way would show nothing.
  expect([...ends].toSorted()).toEqual(["failed", "ok", "partial", "stopped"]);
});

/** The same for the same name, whenever it is asked. */
function seedFrom(name: string): number {
  let seed = 7;
  for (let at = 0; at < name.length; at++)
    seed = (Math.imul(seed, 31) + name.charCodeAt(at)) | 0;
  return seed;
}

test("ARCH-CORE-JOURNAL: cut after any entry, a task goes on to the same end", () => {
  const problems: string[] = [];
  for (const seed of SEEDS.slice(0, 300)) {
    const dice = diceFrom(seed);
    const flow = anyFlow(dice);
    const terms = anyTerms(dice, flow);
    const answer = (run: Run): Outcome =>
      anyEnd(diceFrom(seedFrom(`${seed} ${nameOf(run)}`)), run, terms);
    const whole = play(flow, [{ kind: "begun", terms }], { answer });
    for (let length = 1; length <= whole.length; length++)
      if (
        !isDeepStrictEqual(
          play(flow, whole.slice(0, length), { answer }),
          whole,
        )
      )
        problems.push(`seed ${seed}, cut after ${length}`);
  }
  expect(problems).toEqual([]);
});
