import type { CommitSha } from "../../git/commit.ts";
import type { RunLimits } from "../../model/meter.ts";
import type { ModelTable } from "../../model/prices.ts";
import type { ReviewerDefinition } from "../../reviewer/definition.ts";
import { microDollarsOf, msOf } from "../../reviewer/fields.ts";
import {
  RELEASE,
  type Reviewer,
  type Source,
} from "../../reviewer/reviewer.ts";
import type { Wanted } from "./file.ts";

/** No repository gets more than this, whatever it asks for. */
export const CEILINGS: {
  readonly maxFindings: number;
  readonly limits: RunLimits;
} = {
  maxFindings: 10,
  limits: { turns: 200, timeMs: 60 * 60_000, microDollars: 10_000_000 },
};

interface Chosen<T> {
  readonly value: T;
  readonly source: Source;
}

/** The definition of the release first, then the file, then the ceilings of the release. */
export function tune(
  definition: ReviewerDefinition,
  {
    commit,
    wanted,
    models,
  }: {
    readonly commit: CommitSha;
    readonly wanted: Partial<Wanted>;
    readonly models: ModelTable;
  },
): Reviewer {
  const mode = choose(definition.mode, wanted.mode);
  const model = choose(
    definition.model,
    wanted.model === undefined ? undefined : models.modelNamed(wanted.model),
  );
  const paths = narrow(definition.paths, wanted.paths ?? []);
  const maxFindings = atMost(
    CEILINGS.maxFindings,
    choose(definition.maxFindings, wanted.maxFindings),
  );
  const limit = (
    name: keyof RunLimits,
    asked: number | undefined,
  ): Chosen<number> =>
    atMost(CEILINGS.limits[name], choose(definition.limits[name], asked));
  const { minutes, usdPerRun } = wanted.limits ?? {};
  const turns = limit("turns", wanted.limits?.turns);
  const timeMs = limit(
    "timeMs",
    minutes === undefined ? undefined : msOf(minutes),
  );
  const microDollars = limit(
    "microDollars",
    usdPerRun === undefined ? undefined : microDollarsOf(usdPerRun),
  );
  return {
    definition: {
      ...definition,
      mode: mode.value,
      model: model.value,
      paths: paths.map(({ value }) => value),
      maxFindings: maxFindings.value,
      limits: {
        turns: turns.value,
        timeMs: timeMs.value,
        microDollars: microDollars.value,
      },
    },
    sources: {
      file: commit,
      mode: mode.source,
      model: model.source,
      paths: paths.map(({ source }) => source),
      maxFindings: maxFindings.source,
      limits: {
        turns: turns.source,
        timeMs: timeMs.source,
        microDollars: microDollars.source,
      },
    },
  };
}

const ofFile = <T>(value: T): Chosen<T> => ({
  value,
  source: { from: "settings file" },
});

const ofRelease = <T>(value: T): Chosen<T> => ({ value, source: RELEASE });

const choose = <T>(own: T, wanted: T | undefined): Chosen<T> =>
  wanted === undefined ? ofRelease(own) : ofFile(wanted);

const atMost = (ceiling: number, chosen: Chosen<number>): Chosen<number> =>
  chosen.value > ceiling
    ? { value: ceiling, source: { from: "ceiling", asked: chosen.value } }
    : chosen;

const leavesOut = (pattern: string): boolean => pattern.startsWith("!");

/**
 * Git reads a file that any pattern names, unless one with `!` names it too. So what a team wants to
 * read stands in place of the `**` every definition has, and what the release leaves out stays out.
 */
function narrow(
  own: readonly string[],
  wanted: readonly string[],
): readonly Chosen<string>[] {
  const only = wanted.filter((pattern) => !leavesOut(pattern));
  return [
    ...(only.length === 0
      ? own.filter((pattern) => !leavesOut(pattern)).map(ofRelease)
      : only.map(ofFile)),
    ...own.filter(leavesOut).map(ofRelease),
    ...wanted.filter(leavesOut).map(ofFile),
  ];
}
