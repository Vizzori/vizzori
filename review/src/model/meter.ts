import type { FailureReason } from "./question.ts";
import type { Tokens } from "./prices.ts";

export interface RunLimits {
  /** Answers of a model. */
  readonly turns: number;
  readonly timeMs: number;
  readonly microDollars: number;
}

/** What ended a run from our side. */
export type Stop = "cancelled" | Limit;
export type Limit = "turns" | "time" | "money";

/** One request to a model, for the run record. */
export interface Attempt {
  readonly model: string;
  /** The pause before it. */
  readonly waitedMs: number;
  readonly tookMs: number;
  readonly end: "answered" | "try again" | "stopped" | FailureReason;
  readonly detail: string;
  /** The provider's name for the request, for a question to its support. */
  readonly requestId: string | undefined;
  /** As far as the answer came. */
  readonly tokens: Tokens;
  readonly microDollars: number;
  /** False when it may cost more: the answer broke off before it said how much it was. */
  readonly costKnown: boolean;
  /** What it costs at most. The limit on money goes by this. The same as above when that is known. */
  readonly atMostMicroDollars: number;
}

export interface Spent {
  readonly turns: number;
  readonly microDollars: number;
  /** False when the real price may be higher. */
  readonly costKnown: boolean;
}

/** What one run may use and has used. Every agent of the run spends from the same meter. */
export interface RunMeter {
  /** Aborted when the run is cancelled, and when its time is over. */
  readonly signal: AbortSignal;
  /** Asked before every request. With an answer here, none is sent. */
  stop(): Stop | undefined;
  timeLeftMs(): number;
  /** By the worst that may have been spent. */
  microDollarsLeft(): number;
  /** The limit an agent has used up, all but this share, which is for the one after it. */
  usedUpBut(share: number): Limit | undefined;
  readonly limits: RunLimits;
  record(attempt: Attempt): void;
  attempts(): readonly Attempt[];
  spent(): Spent;
}

/**
 * The same meter for an agent that leaves a share of the money to the next one. When it has to end, it may
 * use that, too: without its answer there is nothing for the next one to do.
 */
export function keeping(
  meter: RunMeter,
  share: number,
  hasToEnd: () => boolean,
): RunMeter {
  const kept = meter.limits.microDollars * share;
  return {
    ...meter,
    microDollarsLeft: () => meter.microDollarsLeft() - (hasToEnd() ? 0 : kept),
  };
}

/** An agent that hears it may not go on has used one answer to ask, and needs one more to end. */
const ANSWERS_TO_END = 2;

/** The clock starts here. */
export function startMeter(limits: RunLimits, cancel: AbortSignal): RunMeter {
  const deadline = performance.now() + limits.timeMs;
  const timeout = AbortSignal.timeout(limits.timeMs);
  const attempts: Attempt[] = [];
  let turns = 0;
  let microDollars = 0;
  /** An answer that broke off is paid for, and nobody said how much. So the worst counts. */
  let atMost = 0;
  return {
    signal: AbortSignal.any([cancel, timeout]),
    stop() {
      if (cancel.aborted) return "cancelled";
      if (timeout.aborted) return "time";
      // Not `>=`: a comparison with something that is not a number must stop the run, too.
      if (!(turns < limits.turns)) return "turns";
      if (!(atMost < limits.microDollars)) return "money";
      return undefined;
    },
    limits,
    timeLeftMs: () => deadline - performance.now(),
    microDollarsLeft: () => limits.microDollars - atMost,
    usedUpBut(share) {
      const own = 1 - share;
      // Turned round like in `stop`, for something that is not a number.
      if (!(turns + ANSWERS_TO_END <= limits.turns * own)) return "turns";
      if (!(atMost < limits.microDollars * own)) return "money";
      if (!(deadline - performance.now() > limits.timeMs * share))
        return "time";
      return undefined;
    },
    record(attempt) {
      attempts.push(attempt);
      microDollars += attempt.microDollars;
      atMost += attempt.atMostMicroDollars;
      if (attempt.end === "answered") turns += 1;
    },
    attempts: () => [...attempts],
    spent: () => ({
      turns,
      microDollars,
      costKnown: attempts.every((attempt) => attempt.costKnown),
    }),
  };
}
