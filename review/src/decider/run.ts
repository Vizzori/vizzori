import { setTimeout as wait } from "node:timers/promises";
import type { Outcome } from "../flow/journal.ts";
import { waitable } from "./clock.ts";
import type { Order } from "./door.ts";
import type { Work } from "./lead.ts";

/** What following a run needs of all that leading a task needs. */
type Way = Pick<Work, "door" | "fits" | "alive" | "graceMs" | "answerMs">;

export interface Ended {
  readonly outcome: Outcome;
  /** Whether whoever did the work said so. Otherwise it is ours, and an answer may still come. */
  readonly answered: boolean;
}

interface Followed {
  readonly name: string;
  /** Without it the run was started before, by a core that is gone. */
  readonly order: Order | undefined;
  /** What is left of its time. */
  readonly timeMs: number;
  readonly halt: AbortSignal;
  /** As what it ends once it was halted. */
  readonly haltedAs: () => Halted;
}

/** Why the core ends a run that would still work. */
export type Halted = typeof STOPPED | typeof LATE_TASK;
export const STOPPED = { status: "cancelled" } as const;
export const LATE_TASK = {
  status: "failed",
  cause: "limit",
  about: "task-time",
} as const;

const BROKE = { status: "failed", cause: "broke" } as const;
const LOST = { status: "lost" } as const;
const LATE = { status: "failed", cause: "limit", about: "time" } as const;

/**
 * Nobody confirmed that it was stopped, so it may still work and spend. This is the only end that no
 * rule can follow with a repeat: two must not do the same work.
 */
const OUT_OF_REACH: Outcome = {
  status: "cancelled",
  stop: "not confirmed",
  microDollars: undefined,
};

/**
 * Whatever happens, a run has an end. The clock is ours: one that hangs cannot be asked, and neither
 * can the way to it.
 */
export async function endOfRun(
  { door, fits, alive, graceMs, answerMs }: Way,
  { name, order, timeMs, halt, haltedAs }: Followed,
): Promise<Ended> {
  const ours = (outcome: Outcome): Ended => ({ outcome, answered: false });
  const microDollars = undefined;
  const isStopped = async (): Promise<boolean> =>
    (await answerTo(() => door.stop(name), answerMs)).came;
  if (!order) {
    const state = await answerTo(() => door.state(name), answerMs, halt);
    // Once it is to be stopped, it does not matter any more whether it works.
    if (state.came ? state.value === "unknown" : !halt.aborted)
      // Told all the same: it may be there after all.
      return ours(
        (await isStopped())
          ? { status: "lost", by: "a restart", microDollars }
          : OUT_OF_REACH,
      );
  }
  const ends = AbortSignal.any([halt, AbortSignal.timeout(waitable(timeMs))]);
  /** One broken connection says nothing about the work, so whoever does it is asked. */
  const toItsEnd = async (): Promise<"over" | "broke"> => {
    let begins = order;
    // Since the last sign of life. One that gives them goes on until its time is up.
    for (let broken = 0; ;) {
      try {
        const begun = begins;
        begins = undefined;
        if (begun) await door.start(begun);
        await door.listen(name, () => {
          broken = 0;
          alive(name);
        });
        return "over";
      } catch {
        // Whoever does the work broke, or only our way to it did.
        broken += 1;
      }
      if (broken === TRIES) return "broke";
      const state = await answerTo(() => door.state(name), answerMs, ends);
      if (!state.came || state.value === "unknown") return "broke";
      if (state.value === "ended") return "over";
      await pause(answerMs, ends);
    }
  };
  const over = toItsEnd();
  const first = await before(ends, over);
  const byItself = first.came && first.value === "over";
  const why = halt.aborted ? haltedAs() : first.came ? BROKE : LATE;
  if (!byItself) {
    if (!(await isStopped())) return ours(OUT_OF_REACH);
    if (!(await before(AbortSignal.timeout(graceMs), over)).came)
      return ours({ ...why, microDollars });
  }
  const result = await answerTo(() => door.result(name), answerMs);
  if (!result.came)
    return ours(
      byItself && !(await isStopped())
        ? OUT_OF_REACH
        : { ...why, microDollars },
    );
  const outcome = readable(result.value, fits);
  if (outcome.status !== "cancelled") return { outcome, answered: true };
  // Whoever does the work knows that it was stopped, and we know why. When it was not us, it was
  // interrupted, for example because its machine was shut down.
  const ended = byItself && why === BROKE ? LOST : why;
  return {
    outcome: { ...ended, microDollars: outcome.microDollars },
    answered: true,
  };
}

/**
 * Whether a run that was given up answers after all, before `over`. Its answer counts for nothing, but
 * a person who looks at the task must see that it came.
 */
export async function answersLate(
  { door, answerMs, graceMs }: Way,
  name: string,
  over: AbortSignal,
): Promise<boolean> {
  for (;;) {
    try {
      const ended = await before(
        over,
        door.listen(name, () => {}),
      );
      if (!ended.came) return false;
    } catch {
      // The way to it is broken, or nobody knows it any more. The next question says which.
    }
    const state = await answerTo(() => door.state(name), answerMs, over);
    if (over.aborted || (state.came && state.value === "unknown")) return false;
    if (state.came && state.value === "ended")
      return (await answerTo(() => door.result(name), answerMs, over)).came;
    await pause(graceMs, over);
  }
}

/**
 * What a run cost that failed because somebody did not answer. They are asked until they do, and for
 * `forMs` at most: then nobody can say it. Without an answer when it was `over` before.
 */
export async function costLater(
  { door, fits, answerMs, graceMs }: Way,
  name: string,
  { forMs, over }: { readonly forMs: number; readonly over: AbortSignal },
): Promise<{ readonly microDollars: number | undefined } | undefined> {
  const ends = AbortSignal.any([over, AbortSignal.timeout(waitable(forMs))]);
  while (!ends.aborted) {
    const said = await answerTo(() => door.cost(name), answerMs, ends);
    const cost = said.came ? costIn(said.value, fits) : undefined;
    if (cost) return cost;
    await pause(graceMs, ends);
  }
  return over.aborted ? undefined : { microDollars: undefined };
}

/** Nothing when it is no price. What is left out is no price either: only `undefined` says so. */
function costIn(
  value: unknown,
  fits: Way["fits"],
): { readonly microDollars: number | undefined } | undefined {
  if (typeof value !== "object" || value === null || !("microDollars" in value))
    return undefined;
  const price = { status: "lost", microDollars: value.microDollars };
  return fits(price) ? { microDollars: price.microDollars } : undefined;
}

/**
 * One result that the journal does not take is the failure of one run, and not the end of the task.
 * Its price counts when that alone is good.
 */
function readable(value: unknown, fits: Way["fits"]): Outcome {
  if (fits(value)) return value;
  const fields = new Map<string, unknown>(
    typeof value === "object" && value !== null ? Object.entries(value) : [],
  );
  const price = { status: "lost", microDollars: fields.get("microDollars") };
  return {
    status: "failed",
    cause: "unreadable",
    microDollars: fits(price) ? price.microDollars : undefined,
  };
}

/** How often one question goes through the door before it counts as not answered. */
const TRIES = 3;

/**
 * Every call may come again and then changes nothing, so one that failed is made again. Nobody waits
 * for the answer any more once `halt` says so.
 */
async function answerTo<T>(
  question: () => Promise<T>,
  answerMs: number,
  halt: AbortSignal = new AbortController().signal,
): Promise<Came<T>> {
  const soon = () => AbortSignal.any([halt, AbortSignal.timeout(answerMs)]);
  for (let tried = 1; ; tried++) {
    try {
      const answer = await before(soon(), question());
      if (answer.came) return answer;
    } catch {
      // The way there broke, and that may pass. After the last try it counts as no answer.
    }
    if (tried === TRIES || halt.aborted) return { came: false };
    await pause(answerMs, halt);
  }
}

/** Not a reason to keep the process alive. Every other wait here is none either. */
const pause = (ms: number, halt: AbortSignal): Promise<Came<void>> =>
  before(halt, wait(ms, undefined, { ref: false }));

type Came<T> =
  { readonly came: true; readonly value: T } | { readonly came: false };

/** What came of the work, when it was over before the signal. */
export function before<T>(
  signal: AbortSignal,
  work: Promise<T>,
): Promise<Came<T>> {
  return new Promise((resolve, reject) => {
    const late = (): void => resolve({ came: false });
    if (signal.aborted) late();
    signal.addEventListener("abort", late, { once: true });
    work
      .then((value) => resolve({ came: true, value }), reject)
      .finally(() => signal.removeEventListener("abort", late));
  });
}
