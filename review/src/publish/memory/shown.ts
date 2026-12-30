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
  /** The reviewers that found it when they last looked. A record of the version before names none. */
  readonly by: readonly string[];
  /** None that looked finds it any more. Nobody checked why. */
  readonly missed: boolean;
  /** When the review began that brought it, in milliseconds. */
  readonly brought: number;
  /** Whether people heard of it, or need not: only a serious one is worth a mail to everybody. */
  readonly told: boolean;
}

/** The last look of one reviewer. */
interface Look {
  readonly reviewer: string;
  readonly commit: CommitSha;
  readonly beganAt: number;
}

/** What the message remembers. It lies in the message itself, and nowhere else. */
export interface Memory {
  /** In milliseconds, when it began to be known that there is no review. What began before is old. */
  readonly beganAt: number;
  /** One for each reviewer that looked at the commit of the message. */
  readonly looks: readonly Look[];
  /** Whether that review happened, and whether people heard of it. If not, they still wait. */
  readonly result: "none" | "untold" | "told";
  /**
   * The comment that tells all that nobody was told before. It is written after this, and that may
   * fail. So only when it is there, people have heard of it. Empty when there was nothing to tell.
   */
  readonly comment: string;
  /** In the order in which people saw them. */
  readonly shown: readonly Shown[];
}

export const NOTHING_SHOWN: Memory = {
  beganAt: 0,
  looks: [],
  result: "none",
  comment: "",
  shown: [],
};

/** The same, when it is known which of our comments are there. */
export function whenSeen(memory: Memory, comments: readonly string[]): Memory {
  if (!comments.includes(memory.comment)) return memory;
  return {
    ...memory,
    result: memory.result === "untold" ? "told" : memory.result,
    // It said nothing of those that were not found again.
    shown: memory.shown.map((one) =>
      one.missed ? one : { ...one, told: true },
    ),
  };
}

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
  /** Whether somebody looked. If so, what was not found again is of another reviewer. */
  readonly looked: boolean;
}

export interface Result {
  /** Its name in the settings. Nothing when none has begun. */
  readonly reviewer: string | undefined;
  readonly commit: CommitSha;
  /** In milliseconds. Not known when there is no record of the review. */
  readonly beganAt: number | undefined;
  /** False when the review did not happen, so that nobody knows what is still there. */
  readonly happened: boolean;
  /** Confirmed and checked, in the order in which they are shown. */
  readonly found: readonly Identified[];
  /** How many new ones a review may show. */
  readonly most: number;
}

/** The name that a file of an earlier commit has now, when git says that it has another one. */
export type WhereNow = (since: CommitSha, path: string) => string | undefined;

/** The commits of which that has to be known, to tell what is new. */
export const askedFor = (
  shown: readonly Shown[],
  { found }: Pick<Result, "found">,
): ReadonlySet<CommitSha> =>
  new Set(
    shown
      .filter((one) =>
        found.some((now) => !isInSameFile(one, now) && hasSameLines(one, now)),
      )
      .map(({ last }) => last),
  );

/**
 * What the message remembers of who looked when. Nothing when it holds something later already: of the
 * same reviewer, or about another commit. Two reviewers of one commit take nothing from each other.
 */
export function lookedAt(
  { beganAt: last, looks }: Memory,
  { reviewer, commit, beganAt }: Result,
): Pick<Memory, "beganAt" | "looks"> | undefined {
  if (beganAt === undefined) return { beganAt: last, looks };
  const isOld =
    beganAt < last ||
    looks.some(
      (one) =>
        beganAt < one.beganAt &&
        (one.reviewer === reviewer ||
          one.commit !== commit ||
          reviewer === undefined),
    );
  if (isOld) return undefined;
  if (reviewer === undefined) return { beganAt, looks };
  const others = looks.filter(
    (one) => one.commit === commit && one.reviewer !== reviewer,
  );
  return { beganAt: last, looks: [...others, { reviewer, commit, beganAt }] };
}

/**
 * Tells what is new from what was shown before. Whether an earlier finding was fixed nobody has
 * checked, so all that can be said about it is whether it was found again.
 *
 * The same result may come twice, when somebody publishes a record once more. What it brought the
 * first time is what it brings now.
 */
export function compareWithShown(
  shown: readonly Shown[],
  { reviewer, commit, beganAt, happened, found, most }: Result,
  whereNow: WhereNow,
): { readonly news: News; readonly shown: readonly Shown[] } {
  // A record that was tampered with may hold one of them many times.
  const now = [...new Map(found.map((one) => [one.identity, one])).values()];
  const known = whichIsWhich(shown, now, whereNow);
  const me = reviewer === undefined ? [] : [reviewer];
  const after = shown.map((one): Earlier => {
    const same = known.get(one);
    const others = one.by.filter((name) => name !== reviewer);
    // As it is now: its first words may speak of lines that are not there any more.
    if (same !== undefined)
      return {
        ...one,
        ...keepable(same),
        last: commit,
        by: [...others, ...me],
        missed: false,
        again: true,
      };
    if (!happened) return { ...one, again: undefined };
    // This one has no say about what others found.
    return others.length > 0
      ? { ...one, by: others, again: undefined }
      : { ...one, by: [], missed: true, again: false };
  });
  const isFromHere = ({ brought, again }: Earlier): boolean =>
    brought === beganAt && again === true;
  const again = new Set(known.values());
  const others = now.filter((one) => !again.has(one));
  const room = Math.max(0, most - after.filter(isFromHere).length);
  const added = others.slice(0, room);
  const tooMany = new Set(others.slice(room));
  const old = new Set(
    [...known].flatMap(([one, same]) =>
      one.brought === beganAt ? [] : [same],
    ),
  );
  return {
    news: {
      fresh: now.filter((one) => !old.has(one) && !tooMany.has(one)),
      leftOut: [...tooMany],
      earlier: after.filter((one) => !isFromHere(one)),
      looked: happened,
    },
    shown: [
      ...after.map(({ again: _again, ...one }) => one),
      ...added.map((one) => ({
        ...keepable(one),
        first: commit,
        last: commit,
        by: me,
        missed: false,
        brought: beganAt ?? 0,
        told: one.finding.severity !== "high",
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
  whereNow: WhereNow,
): ReadonlyMap<Shown, Identified> {
  /** Somebody gave the file another name or another folder. The lines in it are what they were. */
  const hasMoved = (one: Shown, other: Identified): boolean => {
    const path = whereNow(one.last, one.finding.place.path);
    // The same lines in another file are no proof of it: somebody may have made the same mistake twice.
    return path === other.finding.place.path && hasSameLines(one, other);
  };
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
  isInSameFile(one, now) &&
  areNearlySame(one.marks, now.marks);

// What is kept has no key in it, not even in the name of a file.
const isInSameFile = (one: Shown, now: Identified): boolean =>
  one.finding.place.path === asKept(now.finding.place.path);

const hasSameLines = (one: Shown, now: Identified): boolean =>
  one.finding.kind === now.finding.kind && areAllSame(one.marks, now.marks);

/** Everybody who sees the pull request can read the record, so no key may lie in it. */
function keepable({ finding, ...one }: Identified): Identified {
  return { ...one, finding: withoutAnyKey(finding) };
}

function withoutAnyKey(finding: Selected): Selected {
  const { place, alsoAt, problem, failure, consequence } = finding;
  const text = ({ untrusted }: UntrustedText): UntrustedText => ({
    untrusted: asKept(untrusted),
  });
  const at = (one: Place): Place => ({ ...one, path: asKept(one.path) });
  return {
    ...finding,
    place: at(place),
    alsoAt: alsoAt.map(at),
    problem: text(problem),
    failure: text(failure),
    consequence: text(consequence),
  };
}

export const asKept = (text: string): string =>
  withoutKeys(showInvisible(text));
