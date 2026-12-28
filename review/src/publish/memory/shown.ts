import { withoutKeys } from "../../finding/clean/keys.ts";
import type { Place, Selected } from "../../finding/finding.ts";
import { showInvisible, type UntrustedText } from "../../finding/untrusted.ts";
import type { CommitSha } from "../../git/commit.ts";
import type { Identified } from "../check.ts";
import type { Linked } from "../links.ts";

/** A finding that people have seen in the pull request. */
export interface Shown extends Linked {
  readonly identity: string;
  /** The commit it was first shown for. */
  readonly first: CommitSha;
  /** The last commit it was found in. Its lines have their numbers there, and its links lead there. */
  readonly last: CommitSha;
}

/** What the message remembers. It lies in the message itself, and nowhere else. */
export interface Memory {
  /** When the review began whose result stands there, in milliseconds. */
  readonly beganAt: number;
  /** In the order in which people saw them. */
  readonly shown: readonly Shown[];
}

export const NOTHING_SHOWN: Memory = { beganAt: 0, shown: [] };

export interface Earlier extends Shown {
  /** Whether the last review found it again. Nothing when there was none. */
  readonly again: boolean | undefined;
}

/** A result, seen by somebody who knows what was shown before. */
export interface News {
  readonly fresh: readonly Identified[];
  /** New as well, and more than a review may show. */
  readonly leftOut: readonly Selected[];
  readonly earlier: readonly Earlier[];
}

export interface Result {
  readonly commit: CommitSha;
  /** False when the review did not happen, so that nobody knows what is still there. */
  readonly happened: boolean;
  /** Confirmed and checked, in the order in which they are shown. */
  readonly found: readonly Identified[];
  /** How many new ones a review may show. */
  readonly most: number;
}

/**
 * Tells what is new from what was shown before. Whether an earlier finding was fixed nobody has
 * checked, so all that can be said about it is whether it was found again.
 */
export function compareWithShown(
  shown: readonly Shown[],
  { commit, happened, found, most }: Result,
): { readonly news: News; readonly shown: readonly Shown[] } {
  const now = new Map(found.map((one) => [one.identity, one]));
  const earlier = shown.map((one): Earlier => {
    const same = now.get(one.identity);
    // As it is now: its first words may speak of lines that are not there any more.
    return same === undefined
      ? { ...one, again: happened ? false : undefined }
      : { ...one, ...keepable(same), last: commit, again: true };
  });
  for (const { identity } of shown) now.delete(identity);
  const others = [...now.values()];
  const fresh = others.slice(0, most);
  return {
    news: {
      fresh,
      leftOut: others.slice(most).map(({ finding }) => finding),
      earlier,
    },
    shown: [
      ...earlier.map(({ again: _again, ...one }) => one),
      ...fresh.map((one) => ({
        ...keepable(one),
        first: commit,
        last: commit,
      })),
    ],
  };
}

/** Everybody who sees the pull request can read the record, so no key may lie in it. */
function keepable({ finding, ...one }: Identified): Identified {
  return { ...one, finding: withoutAnyKey(finding) };
}

function withoutAnyKey(finding: Selected): Selected {
  const { place, alsoAt, problem, failure, consequence } = finding;
  const text = ({ untrusted }: UntrustedText): UntrustedText => ({
    untrusted: clean(untrusted),
  });
  const at = (one: Place): Place => ({ ...one, path: clean(one.path) });
  return {
    ...finding,
    place: at(place),
    alsoAt: alsoAt.map(at),
    problem: text(problem),
    failure: text(failure),
    consequence: text(consequence),
  };
}

const clean = (text: string): string => withoutKeys(showInvisible(text));
