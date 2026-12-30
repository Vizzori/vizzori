import { checkProposal } from "../finding/check.ts";
import { placesOf, type Finding, type Kind } from "../finding/finding.ts";
import { identityOf, marksOf } from "../finding/identity.ts";
import { readChange } from "../git/change/change.ts";
import type { Told } from "../record/read.ts";
import { confirmedIn } from "../record/record.ts";
import { openFetched, type CodePlace } from "./fetched.ts";
import { linksOf, type Linked, type Lookup } from "./links.ts";

export type LastCheck =
  | {
      readonly ok: true;
      /** All that was confirmed and passed, also what is more than a review may show. */
      readonly found: readonly Identified[];
      readonly withheld: number;
    }
  | { readonly ok: false; readonly problem: string };

/** A finding, and by what it is known again. */
export interface Identified extends Linked {
  readonly identity: string;
  /** One for each line it is about. None when these are too many. */
  readonly marks: readonly string[];
}

/** What the check goes by. None of it comes from the record. */
export interface Measure extends CodePlace {
  /** What the reviewer may report. */
  readonly kinds: readonly Kind[];
  /** Patterns of files nobody may show. */
  readonly closed: readonly string[];
  readonly linkToLines: Lookup["linkToLines"];
}

/**
 * Checks once more all that is about to be shown. The record was written by the process that read
 * the text of a stranger, so nothing in it counts only because it is there. What the code is, and
 * which commit is the newest, comes from what was fetched.
 */
export async function checkAgain(
  record: Told,
  { kinds, closed, linkToLines, ...place }: Measure,
  signal: AbortSignal,
): Promise<LastCheck> {
  const opened = await openFetched(record.head, place, signal);
  if (!opened.ok) return opened;
  const { snapshot, base } = opened.fetched;

  const { selection, findings, settings } = record;
  const all = [...selection.shown, ...selection.leftOut];
  if (all.length === 0) return { ok: true, found: [], withheld: 0 };
  const from = { base, paths: settings.paths, closed };
  const read = await readChange(snapshot, from, signal);
  if (!read.ok)
    return { ok: false, problem: "the change cannot be read again." };
  const { change } = read;
  const confirmed = new Set(confirmedIn(findings).map(whatItIs));
  const found = all
    .filter((finding) =>
      // Each place is a finding of its own, and was confirmed as one.
      placesOf(finding).every((place) => {
        const one = { ...finding, place };
        return (
          confirmed.has(whatItIs(one)) &&
          checkProposal(one, { kinds, change }).ok &&
          identityOf(one, change) === identityOf(finding, change)
        );
      }),
    )
    .map((finding) => ({
      identity: identityOf(finding, change),
      marks: marksOf(finding, change),
      finding,
      links: linksOf(finding, { head: record.head, change, linkToLines }),
    }));
  return { ok: true, found, withheld: all.length - found.length };
}

/** The words may differ: what is shown can hold those of a repeat as well. */
function whatItIs({ kind, place }: Finding): string {
  return JSON.stringify([kind, place.path, place.side, place.from, place.to]);
}
