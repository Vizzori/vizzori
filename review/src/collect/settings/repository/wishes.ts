import {
  listOf,
  maybe,
  oneOf,
  type Check,
  type Shape,
} from "../../../shape/shape.ts";

/** Those in which there are texts for a message. */
const LANGUAGES = ["en"] as const;
export type Language = (typeof LANGUAGES)[number];

export const LANGUAGE: Check<Language> = oneOf(LANGUAGES);

/** What a repository wants of the review as a whole, whoever reviews. */
export interface Wishes {
  /** Of the message. */
  readonly language: Language;
  /** A pull request with this label is not reviewed. */
  readonly skipLabel: string;
  /** Where a pull request may go to be reviewed, besides the main branch. */
  readonly branches: readonly string[];
}

export const NO_WISHES: Wishes = {
  language: "en",
  skipLabel: "vizzori-skip",
  branches: [],
};

/** It comes into a message of ours, so it is made of what means nothing there. */
export const LABEL: Check<string> = {
  called: "the name of a label, of letters, digits, spaces and : . / _ -",
  holds: (value): value is string =>
    typeof value === "string" &&
    /^[\p{L}\p{N}][\p{L}\p{N} :./_-]{0,49}$/u.test(value),
};

const MOST_STARS = 3;

const BRANCH_PATTERN: Check<string> = {
  called: `the name of a branch, or a pattern such as release/* with at most ${MOST_STARS} stars`,
  holds: (value): value is string =>
    typeof value === "string" &&
    /^[^\s:?[\\^~]{1,200}$/.test(value) &&
    (value.match(/\*+/g) ?? []).length <= MOST_STARS,
};

export type Written = {
  readonly [Name in keyof Wishes]: Wishes[Name] | undefined;
};

export const WISHES: Shape<Written> = {
  language: maybe(LANGUAGE),
  skipLabel: maybe(LABEL),
  branches: maybe(listOf(BRANCH_PATTERN)),
};

export const wishesOf = ({
  language = NO_WISHES.language,
  skipLabel = NO_WISHES.skipLabel,
  branches = NO_WISHES.branches,
}: Written): Wishes => ({ language, skipLabel, branches });

/** One star stands for a part of a name, and two for a whole rest with its slashes. */
export function goesThere(
  branch: string,
  { branches }: Pick<Wishes, "branches">,
): boolean {
  return branches.some((pattern) =>
    new RegExp(
      `^${pattern
        .split(/(\*+)/)
        .map((part) =>
          part.startsWith("*")
            ? part === "*"
              ? "[^/]*"
              : ".*"
            : part.replace(/[$()+.\]{|}]/g, "\\$&"),
        )
        .join("")}$`,
    ).test(branch),
  );
}

/** For GitHub, a label is the same one in capital letters. */
export const hasLabel = (
  labels: readonly string[],
  { skipLabel }: Pick<Wishes, "skipLabel">,
): boolean =>
  labels.some((one) => one.toLowerCase() === skipLabel.toLowerCase());
