import { patternOf } from "../git/change/patterns.ts";
import type { ModelTable } from "../model/prices.ts";
import {
  listOf,
  maybe,
  oneOf,
  someOf,
  WHOLE_NUMBER,
  type Check,
  type Shape,
} from "../shape/shape.ts";

/** The fields that a definition of the release and the settings of a repository write alike. */

export const MODE = oneOf(["on", "off"]);

/** Of a reviewer. It stands in the message and becomes a part of file names. */
export const NAME: Check<string> = {
  called: "a name of small letters, digits and dashes, at most 40",
  holds: (value): value is string =>
    typeof value === "string" &&
    value.length <= 40 &&
    /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value),
};

export const modelIn = (models: ModelTable): Check<string> => ({
  called: `one of ${models.names.join(", ")}`,
  holds: (value): value is string =>
    typeof value === "string" && models.modelNamed(value) !== undefined,
});

/**
 * Patterns for git, from the root of the repository. One that begins with `!` leaves files out. Git
 * takes no offence at `/src` or `../src`. It finds nothing there, and nothing would be reviewed.
 */
export const PATHS = someOf<string>({
  called: "a pattern such as src/** or !src/old/**",
  holds: (value): value is string =>
    typeof value === "string" &&
    /^!?[^!/]/.test(value) &&
    !value.includes("\0") &&
    !/\/\/|(^!?|\/)\.\.?(\/|$)/.test(value),
});

/** Patterns of files that no model may see. Such a list only grows, so `!` has no meaning in it. */
export const CLOSED_PATHS: Check<readonly string[]> = listOf<string>({
  called:
    "a pattern such as *.pem or customers/**, with no ! before it and no {a,b} or .. in it",
  holds: (value): value is string =>
    typeof value === "string" && patternOf(value) !== undefined,
});

export interface WrittenLimits {
  readonly usdPerRun: number;
  readonly minutes: number;
  readonly turns: number;
}

export const LIMITS: Shape<WrittenLimits> = {
  usdPerRun: {
    called: "a number of dollars above zero",
    holds: (value): value is number =>
      typeof value === "number" && Number.isFinite(value) && value > 0,
  },
  minutes: WHOLE_NUMBER,
  turns: WHOLE_NUMBER,
};

/** People write minutes and dollars. A run counts in smaller, whole numbers. */
export const msOf = (minutes: number): number => minutes * 60_000;
export const microDollarsOf = (dollars: number): number =>
  Math.round(dollars * 1_000_000);

type Empty = null | readonly never[];

/** A field that has its place and no meaning yet. A value would be ignored, so it is refused. */
export const NOT_YET: Check<Empty | undefined> = maybe({
  called: "empty. It comes later and does not work yet, so take the value out",
  holds: (value): value is Empty =>
    value === null || (Array.isArray(value) && value.length === 0),
});
