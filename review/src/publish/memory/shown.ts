import { withoutKeys } from "../../finding/clean/keys.ts";
import type { Place, Selected } from "../../finding/finding.ts";
import { areAllSame, areNearlySame } from "../../finding/identity.ts";
import { showInvisible, type UntrustedText } from "../../finding/untrusted.ts";
import type { CommitSha } from "../../git/commit.ts";
import type { Identified } from "../check.ts";

/** A finding that people have seen in the pull request. */
export interface Shown extends Identified {
  /** The commit it was first shown for. */
  readonly first: CommitSha;
  /** The last commit it was found in. Its lines have their numbers there, and its links lead there. */
  readonly last: CommitSha;
  /** The last review that happened did not find it. Nobody checked why. */
  readonly missed: boolean;
}

/** What the message remembers. It lies in the message itself, and nowhere else. */
export interface Memory {
  /** When the review began whose result stands there, in milliseconds. */
  readonly beganAt: number;
  /** Whether that review happened. If not, people still wait for one. */
  readonly hasResult: boolean;
  /** In the order in which people saw them. */
  readonly shown: readonly Shown[];
}

export const NOTHING_SHOWN: Memory = {
  beganAt: 0,
  hasResult: false,
  shown: [],
};

export interface Earlier extends Shown {
  /** Whether the last review found it again. Nothing when there was none. */
  readonly again: boolean | undefined;
}

/** A result, seen by somebody who knows what was shown before. */
export interface News {
  readonly fresh: readonly Identified[];
  /** New as well, and more than a review may show. */
  readonly leftOut: readonly Identified[];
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
  // A record that was tampered with may hold one of them many times.
  const now = [...new Map(found.map((one) => [one.identity, one])).values()];
  const known = whichIsWhich(shown, now);
  const earlier = shown.map((one): Earlier => {
    const same = known.get(one);
    // As it is now: its first words may speak of lines that are not there any more.
    return same === undefined
      ? happened
        ? { ...one, missed: true, again: false }
        : { ...one, again: undefined }
      : {
          ...one,
          ...keepable(same),
          last: commit,
          missed: false,
          again: true,
        };
  });
  const again = new Set(known.values());
  const others = now.filter((one) => !again.has(one));
  const fresh = others.slice(0, most);
  return {
    news: {
      fresh,
      leftOut: others.slice(most),
      earlier,
    },
    shown: [
      ...earlier.map(({ again: _again, ...one }) => one),
      ...fresh.map((one) => ({
        ...keepable(one),
        first: commit,
        last: commit,
        missed: false,
      })),
    ],
  };
}

/**
 * Finds each earlier finding among those of the last review. One is never taken for two: when the model
 * reports two at once, it means two defects.
 */
function whichIsWhich(
  shown: readonly Shown[],
  now: readonly Identified[],
): ReadonlyMap<Shown, Identified> {
  const free = new Set(now);
  const known = new Map<Shown, Identified>();
  // Those that are the same come first, so that none of them is given to one that is only near.
  for (const isIt of [isSame, isNear, hasMoved])
    for (const one of shown.filter((earlier) => !known.has(earlier))) {
      const same = [...free].find((other) => isIt(one, other));
      if (same === undefined) continue;
      known.set(one, same);
      free.delete(same);
    }
  return known;
}

const isSame = (one: Shown, now: Identified): boolean =>
  one.identity === now.identity;

const isNear = (one: Shown, now: Identified): boolean =>
  one.finding.kind === now.finding.kind &&
  // What is kept has no key in it, not even in the name of a file.
  one.finding.place.path === clean(now.finding.place.path) &&
  areNearlySame(one.marks, now.marks);

/** Somebody gave the file another name or another folder. The lines in it are what they were. */
const hasMoved = (one: Shown, now: Identified): boolean =>
  one.finding.kind === now.finding.kind && areAllSame(one.marks, now.marks);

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
