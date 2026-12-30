import type { Release } from "../../reviewer/release.ts";
import {
  CLOSED_PATHS,
  LIMITS,
  MODE,
  modelIn,
  NAME,
  NOT_YET,
  PATHS,
  type WrittenLimits,
} from "../../reviewer/fields.ts";
import {
  mapOf,
  maybe,
  objectOf,
  oneOf,
  WHOLE_NUMBER,
  type Check,
  type Mistake,
  type Shape,
} from "../../shape/shape.ts";
import {
  WISHES,
  wishesOf,
  type Wishes,
  type Written as WrittenWishes,
} from "./repository/wishes.ts";
import { readYaml, type Mistaken } from "./yaml-file.ts";

export const SETTINGS_FILE = ".vizzori/review.yaml";

/** What an entry asks for. A field it does not name stays as the release has it. */
export interface Wanted {
  /** The definition behind it. Without it: the one with the name of the entry. */
  readonly uses: string | undefined;
  readonly mode: "on" | "off" | undefined;
  readonly model: string | undefined;
  readonly paths: readonly string[] | undefined;
  readonly maxFindings: number | undefined;
  readonly limits: Partial<WrittenLimits> | undefined;
  readonly skills: unknown;
  readonly ladder: unknown;
}

/** By the name of the entry, in the order of the file. */
export type Entries = Readonly<Record<string, Wanted>>;

type ReadSettings =
  | {
      readonly ok: true;
      readonly reviewers: Entries;
      readonly wishes: Wishes;
      readonly closedPaths: readonly string[];
    }
  | Mistaken;

export interface Written extends WrittenWishes {
  readonly version: 1 | undefined;
  /** Besides those of the service, which stay closed. */
  readonly closedPaths: readonly string[] | undefined;
  readonly reviewers: Entries | undefined;
}

/** Of the form of a settings file. */
export const VERSION: Check<1 | undefined> = maybe({
  called: "1",
  holds: (value): value is 1 => value === 1,
});

/** What an entry can refer to. */
export type Known = Pick<Release, "definitions" | "models">;

export const entriesWith = ({ definitions, models }: Known): Check<Entries> =>
  mapOf(
    NAME,
    objectOf<Wanted>({
      uses: maybe(oneOf([...definitions.keys()])),
      mode: maybe(MODE),
      model: maybe(modelIn(models)),
      paths: maybe(PATHS),
      maxFindings: maybe(WHOLE_NUMBER),
      limits: maybe(
        objectOf<Partial<WrittenLimits>>({
          usdPerRun: maybe(LIMITS.usdPerRun),
          minutes: maybe(LIMITS.minutes),
          turns: maybe(LIMITS.turns),
        }),
      ),
      skills: NOT_YET,
      ladder: NOT_YET,
    }),
  );

const writtenWith = (known: Known): Shape<Written> => ({
  ...WISHES,
  version: VERSION,
  closedPaths: maybe(CLOSED_PATHS),
  reviewers: maybe(entriesWith(known)),
});

export function readSettingsFile(text: string, release: Release): ReadSettings {
  const read = readYaml(text, writtenWith(release), ({ reviewers = {} }) =>
    withoutDefinition(reviewers, namesIn(release)),
  );
  if (!read.ok) return read;
  const { reviewers = {}, closedPaths = [] } = read.value;
  const wishes = wishesOf(read.value);
  return { ok: true, reviewers, wishes, closedPaths };
}

/** What an entry can be about without saying what it uses. */
export const namesIn = ({
  definitions,
  reviewers,
}: Release): readonly string[] => [
  ...definitions.keys(),
  ...reviewers.map(({ definition }) => definition.id),
];

/** The first entry of which nobody can tell what it is: a mistyped name, more often than a new one. */
export function withoutDefinition(
  entries: Entries,
  known: readonly string[],
): Mistake | undefined {
  const lost = Object.entries(entries).find(
    ([name, { uses }]) => uses === undefined && !known.includes(name),
  );
  return lost === undefined
    ? undefined
    : {
        path: ["reviewers", lost[0]],
        called: `one of ${known.join(", ")}, or say with "uses" which of them it uses`,
      };
}
