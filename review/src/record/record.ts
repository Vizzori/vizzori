import type { Dropped, Finding } from "../finding/finding.ts";
import type { CommitSha } from "../git/commit.ts";
import type { Attempt, Stop } from "../model/meter.ts";
import type { Tokens } from "../model/prices.ts";
import type { FailureReason } from "../model/question.ts";
import type { ReviewerDefinition } from "../reviewer/definition.ts";

/** One run of the review. With it, what was said about a change can be checked later. */
export interface RunRecord {
  /** Another number when a field changes its meaning, because old records stay. */
  readonly format: 1;
  readonly startedAt: string;
  readonly tookMs: number;
  /** The folder of git. */
  readonly repository: string;
  readonly base: CommitSha;
  readonly head: CommitSha;
  /** The last commit both have. What came after it on the side of the base is not under review. */
  readonly comparedWith: CommitSha | undefined;
  /** What the run used. A limit may be lower than the release has it. */
  readonly settings: Omit<ReviewerDefinition, "task">;
  readonly sources: {
    readonly settings: "release";
    readonly timeLimit: "release" | "command line";
  };
  /** SHA-256 of all the reviewer is told before it sees a change. */
  readonly instructionsHash: string;
  readonly outcome: Outcome;
  readonly files: {
    readonly changed: readonly string[];
    /** Changed as well, but not under review by the settings. */
    readonly leftOut: readonly string[];
    readonly read: readonly string[];
  };
  /** Nobody has verified them. */
  readonly findings: readonly Finding[];
  readonly dropped: readonly Dropped[];
  readonly attempts: readonly Attempt[];
  readonly tokens: Tokens;
  readonly microDollars: number;
  /** False when the run may have cost more: an answer broke off before it said how much it was. */
  readonly costKnown: boolean;
}

/** A review that had nothing to look at happened as well. */
export function happened(kind: Outcome["kind"]): boolean {
  switch (kind) {
    case "done":
    case "nothing to review":
      return true;
    case "stopped":
    case "failed":
      return false;
  }
}

export type Outcome =
  | {
      readonly kind: "done";
      /** The model that answered, as the provider names it. */
      readonly answeredBy: string;
    }
  | { readonly kind: "nothing to review" }
  /** From here on, the review did not happen. */
  | { readonly kind: "stopped"; readonly by: Stop }
  | {
      readonly kind: "failed";
      readonly reason:
        | FailureReason
        | "no common commit"
        | "too large"
        /** Git, the computer, or a mistake of ours. */
        | "something broke";
      /** For a person. It may quote what the other side sent. */
      readonly detail: string;
    };
