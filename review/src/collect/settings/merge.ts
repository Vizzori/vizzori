import type { CommitSha } from "../../git/commit.ts";
import type { RunLimits } from "../../model/meter.ts";
import type { ReviewerDefinition } from "../../reviewer/definition.ts";
import { microDollarsOf, msOf } from "../../reviewer/fields.ts";
import type { Release } from "../../reviewer/release.ts";
import {
  asReleased,
  RELEASE,
  type Reviewer,
  type Source,
} from "../../reviewer/reviewer.ts";
import type { Entries, Known, Wanted } from "./file.ts";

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

/** Whose settings these are. */
export type Whose =
  | { readonly from: "service settings" }
  | { readonly from: "settings file"; readonly commit: CommitSha };

/**
 * What whoever runs vizzori has set, or what a repository wants, on top of what was there before.
 * Entries that are there already keep their order, and new ones come after them.
 */
export function withEntries(
  { reviewers, definitions, models }: Known & Pick<Release, "reviewers">,
  {
    entries,
    closedPaths = [],
  }: {
    readonly entries: Entries;
    /** More files that no model may see, for every reviewer. */
    readonly closedPaths?: readonly string[] | undefined;
  },
  whose: Whose,
): readonly Reviewer[] {
  const named = new Map(reviewers.map((one) => [one.definition.id, one]));
  for (const [name, wanted] of Object.entries(entries)) {
    const before = named.get(name);
    const definition = definitions.get(
      wanted.uses ?? before?.definition.uses ?? name,
    );
    // Whoever read the entries has refused such a one.
    if (definition === undefined) continue;
    named.set(
      name,
      tune(
        before?.definition.uses === definition.uses
          ? before
          : asReleased({ ...definition, id: name }),
        { wanted, whose, models },
      ),
    );
  }
  const all = [...named.values()].map(({ definition, sources }) => ({
    definition,
    sources: {
      ...sources,
      ...(whose.from === "settings file" ? { file: whose.commit } : {}),
    },
  }));
  return withClosed(all, closedPaths, { from: whose.from });
}

/** The same reviewers, with more files that none of them may see. */
export function withClosed(
  reviewers: readonly Reviewer[],
  paths: readonly string[],
  source: Source,
): readonly Reviewer[] {
  return reviewers.map(({ definition, sources }) => {
    const more = paths.filter((one) => !definition.closedPaths.includes(one));
    return {
      definition: {
        ...definition,
        closedPaths: [...definition.closedPaths, ...more],
      },
      sources: {
        ...sources,
        closedPaths: [...sources.closedPaths, ...more.map(() => source)],
      },
    };
  });
}

/** What was there first, then the entry, then the ceilings of the release. */
export function tune(
  { definition, sources }: Reviewer,
  {
    wanted,
    whose,
    models,
  }: {
    readonly wanted: Partial<Wanted>;
    readonly whose: Whose;
    readonly models: Release["models"];
  },
): Reviewer {
  const { from } = whose;
  const choose = <T>(
    own: T,
    source: Source,
    asked: T | undefined,
  ): Chosen<T> =>
    asked === undefined
      ? { value: own, source }
      : { value: asked, source: { from } };
  const mode = choose(definition.mode, sources.mode, wanted.mode);
  const model = choose(
    definition.model,
    sources.model,
    wanted.model === undefined ? undefined : models.modelNamed(wanted.model),
  );
  const paths = narrow({ definition, sources }, wanted.paths ?? [], { from });
  const maxFindings = atMost(
    CEILINGS.maxFindings,
    choose(definition.maxFindings, sources.maxFindings, wanted.maxFindings),
  );
  const limit = (
    name: keyof RunLimits,
    asked: number | undefined,
  ): Chosen<number> =>
    atMost(
      CEILINGS.limits[name],
      choose(definition.limits[name], sources.limits[name], asked),
    );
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
      file: whose.from === "settings file" ? whose.commit : undefined,
      mode: mode.source,
      model: model.source,
      paths: paths.map(({ source }) => source),
      closedPaths: sources.closedPaths,
      maxFindings: maxFindings.source,
      limits: {
        turns: turns.source,
        timeMs: timeMs.source,
        microDollars: microDollars.source,
      },
    },
  };
}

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
  { definition, sources }: Reviewer,
  wanted: ReviewerDefinition["paths"],
  source: Source,
): readonly Chosen<string>[] {
  const own = definition.paths.map((value, at) => ({
    value,
    source: sources.paths[at] ?? RELEASE,
  }));
  const asked = wanted.map((value) => ({ value, source }));
  const only = asked.filter(({ value }) => !leavesOut(value));
  return [
    ...(only.length === 0
      ? own.filter(({ value }) => !leavesOut(value))
      : only),
    ...own.filter(({ value }) => leavesOut(value)),
    ...asked.filter(({ value }) => leavesOut(value)),
  ];
}
