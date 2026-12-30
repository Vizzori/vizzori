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
  readonly labels: readonly string[];
  /** Whoever wrote it may have no rights in this repository. */
  readonly fromFork: boolean;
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
  /** The account that set this label last. Nothing when the host does not say it. */
  readonly whoLabelled: (
    key: Key,
    label: string,
    signal: AbortSignal,
  ) => Promise<HostAnswer<string | undefined>>;
  readonly messages: (key: Key) => Messages;
  /** A page with the code. By the commit: after the next push the branch has other lines. */
  readonly linkToLines: (lines: Lines) => string;
}

export interface Lines {
  readonly commit: CommitSha;
  readonly path: string;
  readonly from: number;
  readonly to: number;
}

/** Files that both hosts show as a page for people, which has no lines, unless they are asked not to. */
const SHOWN_AS_PAGE =
  /\.(?:md|mdx|markdown|mdown|mkdn|textile|rdoc|org|creole|mediawiki|wiki|rst|asciidoc|adoc|asc|pod|ipynb|csv|tsv|svg|geojson|topojson)$/i;

/** The path as a part of a link. Whoever chose the name of a file cannot say anything with it there. */
export function pathInLink(path: string): string {
  const encoded = encodeURIComponent(path)
    .replaceAll("%2F", "/")
    // The rest of what means something in Markdown, and what `encodeURIComponent` leaves.
    .replace(
      /[!'()*~]/g,
      (one) => `%${one.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  return SHOWN_AS_PAGE.test(path) ? `${encoded}?plain=1` : encoded;
}

/** What a key that writes may do, as far as the host says so. */
export interface Rights {
  /** Why it can write no message, when that is certain. */
  readonly missing: string | undefined;
  /** What it may do besides, and vizzori never needs. Nothing when the host does not say. */
  readonly tooMuch: readonly string[] | undefined;
}

/** All that is ever written to a host. There is no way to approve or to merge in it, on purpose. */
export interface Messages {
  /** Whose key this is. */
  account(signal: AbortSignal): Promise<HostAnswer<number>>;
  rights(signal: AbortSignal): Promise<HostAnswer<Rights>>;
  page(number: number, signal: AbortSignal): Promise<HostAnswer<Page>>;
  write(text: SafeText, signal: AbortSignal): Promise<HostAnswer<number>>;
  change(
    id: number,
    text: SafeText,
    signal: AbortSignal,
  ): Promise<HostAnswer<number>>;
  /** For a comment of ours that says nothing new any more. */
  remove(id: number, signal: AbortSignal): Promise<HostAnswer<undefined>>;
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

/** It comes into a message, so it is made of what means nothing there. */
export const ACCOUNT: Check<string> = {
  called: "the name of an account",
  holds: (value): value is string =>
    typeof value === "string" && /^[\w.-]{1,255}(?:\[bot\])?$/.test(value),
};

/** It becomes a part of what git is asked for, so it must not mean more than a name there. */
export const BRANCH: Check<string> = {
  called: "the name of a branch",
  holds: (value): value is string =>
    typeof value === "string" && /^[^\s:*?[\\^~]+$/.test(value),
};
