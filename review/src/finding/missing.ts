import { ROOT, toRepoPath, type RepoPath } from "../git/path.ts";
import type { UntrustedText } from "./untrusted.ts";

/**
 * What a reviewer can lack. A fixed list, so that a program can act on a word of it. It names needs
 * and nobody who could help: what happens next is not for an agent to decide.
 */
export const NEEDS = [
  "file",
  "previous-version",
  "intent",
  "run",
  "whole-repository",
  "other-repository",
  "other",
] as const;
export type Need = (typeof NEEDS)[number];

/** Something without which the reviewer could not judge. Its word, and nobody has checked it. */
export interface Missing {
  readonly what: Need;
  /** Nothing when it is not about one file. */
  readonly path?: RepoPath | undefined;
  readonly why: UntrustedText;
}

/**
 * What a program cannot act on stays, as `other`. Without its path, or with another word, it would
 * ask for more than the reviewer did.
 */
export function missingOf(
  what: string,
  path: string | null,
  why: string,
): Missing {
  const need = NEEDS.find((one) => one === what);
  const place = path === null || path === "" ? ROOT : toRepoPath(path);
  if (need === undefined || place === undefined)
    return { what: "other", why: { untrusted: why } };
  return place === ROOT
    ? { what: need, why: { untrusted: why } }
    : { what: need, path: place, why: { untrusted: why } };
}
