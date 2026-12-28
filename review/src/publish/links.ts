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

/**
 * The one line with links, for the findings in the order in which they are numbered. It stands outside
 * the quotation, because nobody can click on anything in there. So it holds our own words, numbers
 * that were checked, and links.
 */
export function linkLine(findings: readonly Linked[]): string | undefined {
  if (findings.length === 0) return undefined;
  let room = MAX_LINKS;
  const all = findings.map(({ finding, links }, at) => {
    const places = placesOf(finding).flatMap((place, which) => {
      const link = links[which] ?? null;
      if (link === null || link.length > room) return [];
      room -= link.length;
      return [`[${nameOf(place)}](${link})`];
    });
    return `${at + 1} ${places.length === 0 ? "(no link)" : places.join(", ")}`;
  });
  return `Open the code: ${all.join(" · ")}`;
}

const nameOf = ({ from, to }: Place): string =>
  from === to ? `line ${from}` : `lines ${from}-${to}`;
