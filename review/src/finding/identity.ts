import { createHash } from "node:crypto";
import type { Change } from "../git/change/change.ts";
import { linesOf } from "./check.ts";
import type { Finding } from "./finding.ts";

/**
 * By this a finding is known again after a push. It is made of the file, the kind and the text of the
 * lines without their spacing. So it stays when the lines move, or when the finding comes in other
 * words, and it goes when somebody writes the lines anew.
 */
export function identityOf(finding: Finding, change: Change): string {
  const text = textsOf(finding, change).join("");
  return hash(JSON.stringify([finding.place.path, finding.kind, text])).slice(
    0,
    32,
  );
}

/** A finding about more lines is known again only by its identity: their marks would fill the message. */
const MAX_MARKED = 60;

/**
 * A mark for the text of each line. By these a finding is known again when the model points at a line
 * more or less than before. A line without a letter or a digit, such as a brace, gets an empty mark:
 * it is everywhere, so it tells nothing.
 */
export function marksOf(finding: Finding, change: Change): readonly string[] {
  const texts = textsOf(finding, change);
  if (texts.length > MAX_MARKED) return [];
  return texts.map((text) =>
    /[\p{L}\p{N}]/u.test(text) ? hash(text).slice(0, 8) : "",
  );
}

/**
 * Whether both are about the same lines, or nearly: laid over each other they agree on every line they
 * have in common, and that is at least half of the longer one. With less in common they may well be two
 * defects, and one of them would pass for known.
 */
export function areNearlySame(
  one: readonly string[],
  other: readonly string[],
): boolean {
  const needed = Math.max(telling(one), telling(other)) / 2;
  if (needed === 0) return false;
  for (let shift = 1 - other.length; shift < one.length; shift++) {
    const common = one.slice(Math.max(0, shift), other.length + shift);
    const start = Math.max(0, -shift);
    if (
      telling(common) >= needed &&
      common.every((mark, at) => mark === other[start + at])
    )
      return true;
  }
  return false;
}

const telling = (marks: readonly string[]): number =>
  marks.filter((mark) => mark !== "").length;

const textsOf = ({ place }: Finding, change: Change): readonly string[] =>
  (linesOf(place, change)?.texts ?? []).map((text) => text.replace(/\s+/g, ""));

const hash = (text: string): string =>
  createHash("sha256").update(text).digest("hex");
