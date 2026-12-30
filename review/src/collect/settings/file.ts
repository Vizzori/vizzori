import type { ModelTable } from "../../model/prices.ts";
import {
  LIMITS,
  MODE,
  modelIn,
  NOT_YET,
  PATHS,
  type WrittenLimits,
} from "../../reviewer/fields.ts";
import {
  maybe,
  objectOf,
  WHOLE_NUMBER,
  type Check,
  type Shape,
} from "../../shape/shape.ts";
import { readYaml, type Mistaken } from "./yaml-file.ts";

export const SETTINGS_FILE = ".vizzori/review.yaml";

/** What a repository asks for. A field it does not name stays as the release has it. */
export interface Wanted {
  readonly mode: "on" | "off" | undefined;
  readonly model: string | undefined;
  readonly paths: readonly string[] | undefined;
  readonly maxFindings: number | undefined;
  readonly limits: Partial<WrittenLimits> | undefined;
  readonly skills: unknown;
  readonly ladder: unknown;
}

type ReadSettings =
  { readonly ok: true; readonly wanted: Partial<Wanted> } | Mistaken;

interface Written {
  readonly version: 1 | undefined;
  readonly reviewers: { readonly bugs: Wanted | undefined } | undefined;
}

/** Of the form of a settings file. */
export const VERSION: Check<1 | undefined> = maybe({
  called: "1",
  holds: (value): value is 1 => value === 1,
});

const writtenWith = (models: ModelTable): Shape<Written> => ({
  version: VERSION,
  reviewers: maybe(
    objectOf({
      bugs: maybe(
        objectOf<Wanted>({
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
      ),
    }),
  ),
});

export function readSettingsFile(
  text: string,
  models: ModelTable,
): ReadSettings {
  const read = readYaml(text, writtenWith(models));
  return read.ok
    ? { ok: true, wanted: read.value.reviewers?.bugs ?? {} }
    : read;
}
