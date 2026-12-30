import type { ModelTable } from "../model/prices.ts";
import type { ReviewerDefinition } from "./definition.ts";
import type { Reviewer } from "./reviewer.ts";

/** What this release brings, as whoever runs it has set it. What a repository wants comes on top. */
export interface Release {
  /** By their names. An entry of the settings says which of them it uses. */
  readonly definitions: ReadonlyMap<string, ReviewerDefinition>;
  /** The entries every repository has. */
  readonly reviewers: readonly Reviewer[];
  readonly models: ModelTable;
}
