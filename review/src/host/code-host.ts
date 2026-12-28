import type { Key } from "../access/access.ts";
import type { SafeText } from "../finding/clean/safe.ts";
import { isCommitSha, type CommitSha } from "../git/commit.ts";
import type { Check } from "../shape/shape.ts";
import type { HostAnswer } from "./request.ts";

/**
 * What GitHub and GitLab have in common, under one name each. GitLab calls a pull request a merge
 * request, and a comment a note.
 */
export interface PullRequest {
  readonly open: boolean;
  readonly head: CommitSha;
  /** Where the pull request goes. */
  readonly baseBranch: string;
  /** The branch the host calls the default one. */
  readonly mainBranch: string;
}

export interface Comment {
  readonly id: number;
  /** Nobody when the account is gone. */
  readonly author: number | undefined;
  readonly body: string;
}

/** Part of a list, the oldest first. */
export interface Page {
  readonly comments: readonly Comment[];
  readonly more: boolean;
}

/** One pull request on one host. Nothing is asked before somebody comes with a key. */
export interface PullRequestPlace {
  /** Such as `shop/till`. */
  readonly project: string;
  readonly number: number;
  readonly code: {
    readonly url: string;
    /** The name under which the host keeps the head, also when it comes from a fork. */
    readonly headRef: string;
  };
  readonly read: (
    key: Key,
    signal: AbortSignal,
  ) => Promise<HostAnswer<PullRequest>>;
  readonly messages: (key: Key) => Messages;
}

/** All that is ever written to a host. There is no way to approve or to merge in it, on purpose. */
export interface Messages {
  /** Whose key this is. */
  account(signal: AbortSignal): Promise<HostAnswer<number>>;
  page(number: number, signal: AbortSignal): Promise<HostAnswer<Page>>;
  write(text: SafeText, signal: AbortSignal): Promise<HostAnswer<number>>;
  change(
    id: number,
    text: SafeText,
    signal: AbortSignal,
  ): Promise<HostAnswer<number>>;
  linkTo(id: number): string;
}

/** Undefined when what follows the address of the host is no pull request there. */
export type FindPullRequest = (
  host: string,
  path: string,
) => PullRequestPlace | undefined;

export const COMMIT: Check<CommitSha> = {
  called: "the full name of a commit",
  holds: (value): value is CommitSha =>
    typeof value === "string" && isCommitSha(value),
};

/** It becomes a part of what git is asked for, so it must not mean more than a name there. */
export const BRANCH: Check<string> = {
  called: "the name of a branch",
  holds: (value): value is string =>
    typeof value === "string" && /^[^\s:*?[\\^~]+$/.test(value),
};
