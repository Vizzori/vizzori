import type { Change, ChangedFile, DiffLine } from "../git/change/change.ts";
import { shownPath } from "../git/path.ts";
import type { Dropped, Finding, Kind, Place, Proposal } from "./finding.ts";
import { showInvisible } from "./untrusted.ts";

/** What a reviewer may talk about. */
export interface Allowed {
  readonly kinds: readonly Kind[];
  readonly change: Change;
}

/**
 * Whether a reviewer may say this. It asks no model and repairs nothing: a finding that points at
 * the wrong lines is not moved to better ones.
 *
 * Whether a failure that is named is also real, only the verifier can tell.
 */
export function checkProposal(
  proposal: Proposal,
  { kinds, change }: Allowed,
):
  | { readonly ok: true; readonly finding: Finding }
  | {
      readonly ok: false;
      readonly why: Exclude<Dropped["why"], "cannot be read">;
    } {
  const kind = kinds.find((one) => one === proposal.kind);
  const { failure } = proposal;
  if (kind === undefined) return { ok: false, why: "another kind" };
  if (linesOf(proposal.place, change) === undefined)
    return { ok: false, why: "outside the diff" };
  if (failure === undefined || failure.untrusted.trim() === "")
    return { ok: false, why: "no failure named" };
  return { ok: true, finding: { ...proposal, kind, failure } };
}

/**
 * The file, the text of the lines, and what stands above and below them in the same piece. Nothing when they are not all in one piece of the diff.
 */
export function linesOf(
  { path, side, from, to }: Place,
  { files }: Change,
):
  | {
      readonly file: ChangedFile;
      readonly texts: readonly string[];
      readonly above: readonly string[];
      readonly below: readonly string[];
    }
  | undefined {
  const file = files.find((one) => showInvisible(shownPath(one.path)) === path);
  if (file === undefined) return undefined;
  for (const hunk of file.hunks) {
    // Within a piece no line is missing, so there are as many as the numbers say.
    const own = hunk.filter((line) => numberOn(side, line) !== undefined);
    const start = own.findIndex((line) => numberOn(side, line) === from);
    const end = own.findIndex((line) => numberOn(side, line) === to);
    if (start === -1 || end < start) continue;
    const textsOf = (lines: readonly DiffLine[]) =>
      lines.map(({ text }) => text);
    return {
      file,
      texts: textsOf(own.slice(start, end + 1)),
      above: textsOf(own.slice(0, start)),
      below: textsOf(own.slice(end + 1)),
    };
  }
  return undefined;
}

function numberOn(side: Place["side"], line: DiffLine): number | undefined {
  switch (line.kind) {
    case "context":
      return line[side];
    case "added":
      return side === "new" ? line.new : undefined;
    case "removed":
      return side === "old" ? line.old : undefined;
  }
}
