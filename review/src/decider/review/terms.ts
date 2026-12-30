import type { Limit, Terms } from "../../flow/journal.ts";
import { REVIEW, REVIEWERS } from "./flow.ts";

const minutes = (count: number): number => count * 60_000;

/** The sums of a release, until they are measured on a real model. A person can choose others. */
export const RUN_OF_A_REVIEWER: Limit = {
  microDollars: 2_000_000,
  timeMs: minutes(15),
};
export const RUN_OF_A_VERIFIER: Limit = {
  microDollars: 500_000,
  timeMs: minutes(10),
};
const PROGRAM: Limit = { microDollars: 0, timeMs: minutes(2) };

/** Ten minutes and an hour, so that an outage of an hour is ridden out. */
export const PAUSES_MS: readonly number[] = [minutes(10), minutes(60)];
/** So many whole reviews of one pull request fit into a day. */
const REVIEWS_A_DAY = 3;

export interface Chosen {
  /** Those that are on, in the order in which they are paid. */
  readonly reviewers: readonly {
    readonly name: string;
    readonly limit?: Limit;
  }[];
  /** Typed by a person in place of the sum that is counted. */
  readonly microDollars?: number;
  readonly microDollarsADay?: number;
}

/**
 * What a review begins with. Its money is counted and not typed: every reviewer that is on can start
 * beside the others, and half as much again is there for verifying, which is a third of the whole.
 */
export function termsFor(chosen: Chosen): Omit<Terms, "task"> {
  const limits = Object.fromEntries(
    chosen.reviewers.map(({ name, limit = RUN_OF_A_REVIEWER }) => [
      `look.${name}`,
      limit,
    ]),
  );
  const looking = Object.values(limits).reduce(
    (sum, { microDollars }) => sum + microDollars,
    0,
  );
  const {
    microDollars = looking + Math.ceil(looking / 2),
    microDollarsADay = REVIEWS_A_DAY * microDollars,
  } = chosen;
  return {
    flow: { name: REVIEW.name, version: REVIEW.version },
    microDollars,
    microDollarsADay,
    timeMs: minutes(60),
    pausesMs: PAUSES_MS,
    askCostMs: minutes(24 * 60),
    atOnce: Math.max(4, chosen.reviewers.length),
    lists: {
      [REVIEWERS]: chosen.reviewers.map(({ name }) => ({ item: name })),
    },
    limits: {
      ...limits,
      collect: PROGRAM,
      sort: PROGRAM,
      verify: RUN_OF_A_VERIFIER,
      select: PROGRAM,
      message: PROGRAM,
    },
  };
}
