import type {
  Dropped,
  Finding,
  Selected,
  Verdict,
} from "../finding/finding.ts";
import type { Masked } from "../finding/clean/keys.ts";
import type { Missing } from "../finding/missing.ts";
import type { UntrustedText } from "../finding/untrusted.ts";
import type { CommitSha } from "../git/commit.ts";
import type { Attempt, Stop } from "../model/meter.ts";
import type { Tokens } from "../model/prices.ts";
import type { FailureReason } from "../model/question.ts";
import type { ReviewerSettings } from "../reviewer/definition.ts";
import type { Sources } from "../reviewer/reviewer.ts";

/** One run of the review. With it, what was said about a change can be checked later. */
export interface RunRecord {
  /** Another number when a field changes its meaning, because old records stay. */
  readonly format: 4;
  readonly startedAt: string;
  readonly tookMs: number;
  /** The folder of git. */
  readonly repository: string;
  readonly base: CommitSha;
  readonly head: CommitSha;
  /** The last commit both have. What came after it on the side of the base is not under review. */
  readonly comparedWith: CommitSha | undefined;
  /** What the run used, whoever decided it. */
  readonly settings: ReviewerSettings;
  readonly sources: Sources;
  /** SHA-256 of all that both agents are told before they see a change. */
  readonly instructionsHash: string;
  readonly outcome: Outcome;
  readonly files: {
    readonly changed: readonly string[];
    /** Changed as well, but not under review by the settings. */
    readonly leftOut: readonly string[];
    /** Changed as well, and no model saw them. Records from before 2026-12-31 do not say it. */
    readonly closed?: readonly string[] | undefined;
    /** So many of those only because the change is too big to tell what they hold. */
    readonly closedInDoubt?: number | undefined;
    /** Closed files that an agent wanted to read, changed or not. */
    readonly closedAsked?: readonly string[] | undefined;
    readonly read: readonly string[];
    /** The first agent wanted to read more. Records from before 2026-12-30 do not say it. */
    readonly stoppedEarly?: boolean | undefined;
  };
  /** Everything that went to the second agent, in the order it went there. */
  readonly findings: readonly VerifiedFinding[];
  readonly selection: Selection;
  readonly dropped: readonly Dropped[];
  /** What the reviewer said it lacked. Records from before 2026-12-30 do not say it. */
  readonly missing?: readonly Missing[] | undefined;
  /**
   * How many different texts that look like a key were hidden from the model. The texts themselves are
   * nowhere. Records from before 2026-12-31 do not say it.
   */
  readonly maskedKeys?: number | undefined;
  /** Where they stand. Records from before 2026-12-31 do not say it. */
  readonly masked?: readonly Masked[] | undefined;
  readonly attempts: readonly Attempt[];
  readonly tokens: Tokens;
  readonly microDollars: number;
  /** False when the run may have cost more: an answer broke off before it said how much it was. */
  readonly costKnown: boolean;
}

/** A finding, and what the second agent made of it. */
export interface VerifiedFinding {
  readonly finding: Finding;
  readonly verification: Verification;
}

export type Verification =
  | {
      readonly kind: Verdict;
      readonly why: UntrustedText;
      /** The model that answered, as the provider names it. */
      readonly answeredBy: string;
    }
  | { readonly kind: "not verified"; readonly because: WhyNot };

/** What is confirmed, in the order in which it is shown. Each has the words of its repeats in it. */
export interface Selection {
  readonly shown: readonly Selected[];
  /** More than a review may show. */
  readonly leftOut: readonly Selected[];
}

export function confirmedIn(
  findings: readonly VerifiedFinding[],
): readonly Finding[] {
  return findings
    .filter(({ verification }) => verification.kind === "confirmed")
    .map(({ finding }) => finding);
}

/** One reason for each finding that got no verdict. */
export function whyNotVerified(
  findings: readonly VerifiedFinding[],
): readonly WhyNot[] {
  return findings.flatMap(({ verification }) =>
    verification.kind === "not verified" ? [verification.because] : [],
  );
}

/** A review that had nothing to look at happened as well. */
export function happened(kind: Outcome["kind"]): boolean {
  switch (kind) {
    case "done":
    case "nothing to review":
      return true;
    case "off":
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
  /** Nobody wanted one. */
  | { readonly kind: "off" }
  /** The review did not happen. */
  | WhyNot;

export interface Stopped {
  readonly kind: "stopped";
  readonly by: Stop;
  /**
   * The agent used its share of this limit for reading and never answered. Records from before
   * 2026-12-31 do not say it: there it was an answer that cannot be read.
   */
  readonly onlyRead?: boolean | undefined;
}

/** Why a review, or the verification of one finding, did not happen. */
export type WhyNot =
  | Stopped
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
