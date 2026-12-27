import type { Change, DiffLine } from "../git/change/change.ts";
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
  | { readonly ok: false; readonly why: Dropped["why"] } {
  const kind = kinds.find((one) => one === proposal.kind);
  const { failure } = proposal;
  if (kind === undefined) return { ok: false, why: "another kind" };
  if (!isInDiff(proposal.place, change))
    return { ok: false, why: "outside the diff" };
  if (failure === undefined || failure.untrusted.trim() === "")
    return { ok: false, why: "no failure named" };
  return { ok: true, finding: { ...proposal, kind, failure } };
}

/** Every line of the place is in one piece of the diff. Within a piece no line is missing. */
function isInDiff({ path, side, from, to }: Place, { files }: Change): boolean {
  const file = files.find((one) => showInvisible(shownPath(one.path)) === path);
  return (
    from <= to &&
    file !== undefined &&
    file.hunks.some((hunk) => {
      const numbers = hunk.map((line) => numberOn(side, line));
      return numbers.includes(from) && numbers.includes(to);
    })
  );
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
