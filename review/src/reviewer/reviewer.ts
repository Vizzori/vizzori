import type { CommitSha } from "../git/commit.ts";
import type { RunLimits } from "../model/meter.ts";
import type { ReviewerDefinition } from "./definition.ts";

/** Where one value came from. */
export type Source =
  | { readonly from: "release" }
  /** Whoever runs vizzori decided it. */
  | { readonly from: "service settings" }
  | { readonly from: "settings file" }
  /** The file asked for more than the release allows. In the unit of the value. */
  | { readonly from: "ceiling"; readonly asked: number }
  | { readonly from: "command line" };

/** For every value a repository may change. All others come from the release. */
export interface Sources {
  /** The commit whose settings file was read. None when it has no such file. */
  readonly file: CommitSha | undefined;
  readonly mode: Source;
  readonly model: Source;
  /** One for each pattern. */
  readonly paths: readonly Source[];
  /** One for each pattern. */
  readonly closedPaths: readonly Source[];
  readonly maxFindings: Source;
  readonly limits: { readonly [Name in keyof RunLimits]: Source };
}

/** A reviewer as it runs, and who decided what about it. */
export interface Reviewer {
  readonly definition: ReviewerDefinition;
  readonly sources: Sources;
}

export const RELEASE: Source = { from: "release" };

export function asReleased(definition: ReviewerDefinition): Reviewer {
  return {
    definition,
    sources: {
      file: undefined,
      mode: RELEASE,
      model: RELEASE,
      paths: definition.paths.map(() => RELEASE),
      closedPaths: definition.closedPaths.map(() => RELEASE),
      maxFindings: RELEASE,
      limits: { turns: RELEASE, timeMs: RELEASE, microDollars: RELEASE },
    },
  };
}

/** The same reviewer with less time. The person at the command line decided it. */
export function withTimeLimit(
  { definition, sources }: Reviewer,
  timeMs: number,
): Reviewer {
  return {
    definition: { ...definition, limits: { ...definition.limits, timeMs } },
    sources: {
      ...sources,
      limits: { ...sources.limits, timeMs: { from: "command line" } },
    },
  };
}
