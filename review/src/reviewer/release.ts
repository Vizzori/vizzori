import type { ModelTable } from "../model/prices.ts";
import type { ReviewerDefinition } from "./definition.ts";

/** What this release brings, as whoever runs it has set it. What a repository wants comes on top. */
export interface Release {
  readonly definition: ReviewerDefinition;
  readonly models: ModelTable;
}
