import type { Finding, Kind, Place, Proposal } from "../finding/finding.ts";
import type { Change, DiffLine } from "../git/change/change.ts";
import { shownPath } from "../git/path.ts";

export type WhyDropped =
  "another kind" | "outside the diff" | "no failure named";

export interface Checked {
  readonly kept: readonly Finding[];
  readonly dropped: readonly {
    readonly proposal: Proposal;
    readonly why: WhyDropped;
  }[];
}

/**
 * Drops what a reviewer may not say. It asks no model and repairs nothing: a finding that points at
 * the wrong lines is not moved to better ones.
 *
 * Whether a failure that is named is also real, only the verifier can tell.
 */
export function checkProposals(
  proposals: readonly Proposal[],
  allowed: { readonly kinds: readonly Kind[]; readonly change: Change },
): Checked {
  const kept: Finding[] = [];
  const dropped: { proposal: Proposal; why: WhyDropped }[] = [];
  for (const proposal of proposals) {
    const kind = allowed.kinds.find((one) => one === proposal.kind);
    const { failure } = proposal;
    if (kind === undefined) dropped.push({ proposal, why: "another kind" });
    else if (!isInDiff(proposal.place, allowed.change))
      dropped.push({ proposal, why: "outside the diff" });
    else if (failure === undefined || failure.untrusted.trim() === "")
      dropped.push({ proposal, why: "no failure named" });
    else kept.push({ ...proposal, kind, failure });
  }
  return { kept, dropped };
}

/** Every line of the place is in one piece of the diff. Within a piece no line is missing. */
function isInDiff({ path, side, from, to }: Place, { files }: Change): boolean {
  const file = files.find((one) => shownPath(one.path) === path);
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
