import { checkProposal, type Allowed } from "../../finding/check.ts";
import type {
  Dropped,
  Finding,
  Proposal,
  Unreadable,
} from "../../finding/finding.ts";

export interface Checked {
  readonly kept: readonly Finding[];
  readonly dropped: readonly Dropped[];
}

/** Drops what a reviewer may not say, and keeps the reason. */
export function checkProposals(
  {
    proposals,
    unreadable,
  }: {
    readonly proposals: readonly Proposal[];
    readonly unreadable: readonly Unreadable[];
  },
  allowed: Allowed,
): Checked {
  const kept: Finding[] = [];
  const dropped: Dropped[] = unreadable.map((proposal) => ({
    proposal,
    why: "cannot be read",
  }));
  for (const proposal of proposals) {
    const checked = checkProposal(proposal, allowed);
    if (checked.ok) kept.push(checked.finding);
    else dropped.push({ proposal, why: checked.why });
  }
  return { kept, dropped };
}
