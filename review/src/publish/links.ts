import { linesOf } from "../finding/check.ts";
import { withoutKeys } from "../finding/clean/keys.ts";
import { placesOf, type Place, type Selected } from "../finding/finding.ts";
import type { Change } from "../git/change/change.ts";
import type { CommitSha } from "../git/commit.ts";
import { isRepoPath } from "../git/path.ts";
import type { PullRequestPlace } from "../host/code-host.ts";
import type { Check } from "../shape/shape.ts";

/** An address that is safe outside the quotation. Nothing when lines can have none. */
export type Link = string | null;

export interface Linked {
  readonly finding: Selected;
  /** One for each of its places, in the same order. */
  readonly links: readonly Link[];
}

/** Nothing in it can end the brackets of a link, or begin anything else. */
export const LINK: Check<string> = {
  called: "a link",
  holds: (value): value is string =>
    typeof value === "string" && /^https?:\/\/[^\s()<>"'`\\@]+$/.test(value),
};

/** A path can have thousands of characters, and the message remembers every link. */
const MAX_LINK = 1_000;

/** Where to look, and who knows how the host calls it. */
export interface Lookup {
  readonly head: CommitSha;
  readonly change: Change;
  readonly linkToLines: PullRequestPlace["linkToLines"];
}

export function linksOf(finding: Selected, lookup: Lookup): readonly Link[] {
  return placesOf(finding).map((place) => linkTo(place, lookup));
}

function linkTo(place: Place, { head, change, linkToLines }: Lookup): Link {
  const file = linesOf(place, change)?.file;
  if (file === undefined) return null;
  const { side, from, to } = place;
  const path = side === "new" ? file.path : (file.before ?? file.path);
  if (!canStandInLink(path)) return null;
  // A removed line is in no later commit than the one the branch began at.
  const commit = side === "new" ? head : change.base;
  const link = linkToLines({ commit, path, from, to });
  return link.length <= MAX_LINK && LINK.holds(link) ? link : null;
}

/**
 * A name with `..` in it could lead anywhere on the host, one that is no text leads nowhere, and one
 * that looks like a key stands nowhere in the message.
 */
const canStandInLink = (path: string): boolean =>
  isRepoPath(path) && !path.includes("\uFFFD") && withoutKeys(path) === path;

/** Of all links together. The findings need the room more. */
const MAX_LINKS = 8_000;

/** How a language says it. */
export interface PlaceWords {
  readonly lines: (from: number, to: number) => string;
  readonly noLink: string;
}

/**
 * What a person clicks on, for each finding. It stands outside the quotations, because nobody can click
 * on anything in there. So it holds our own words, numbers that were checked, links, and the name of a
 * file only when that can mean nothing else.
 */
export function linkTexts(
  findings: readonly Linked[],
  { lines, noLink }: PlaceWords,
): readonly string[] {
  let room = MAX_LINKS;
  return findings.map(({ finding, links }) =>
    placesOf(finding)
      .slice(0, MAX_PLACES)
      .map((place, which) => {
        const name = plainNameOf(place.path);
        const where = lines(place.from, place.to);
        const text = name === undefined ? where : `${name}, ${where}`;
        const link = links[which] ?? null;
        if (link === null || link.length > room) return `${text} (${noLink})`;
        room -= link.length;
        return `[${text}](${link})`;
      })
      .join(", "),
  );
}

/** The quotation below names all of them. */
const MAX_PLACES = 10;

/** The last part of a path, as text of ours. Nothing when it could be read as something else there. */
function plainNameOf(path: string): string | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return /^(?!www\.)[\w.-]{1,80}$/i.test(name) && withoutKeys(path) === path
    ? name.replaceAll("_", "\\_")
    : undefined;
}
