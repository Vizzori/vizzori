import type { Finding } from "../finding/finding.ts";
import {
  confirmedIn,
  type Selection,
  type VerifiedFinding,
} from "../record/record.ts";

/**
 * Picks what a person gets to see: only what is confirmed, a repeat together with what it repeats,
 * and at most so many. It asks no model. The findings come in the order in which they are shown.
 */
export function selectFindings(
  findings: readonly VerifiedFinding[],
  most: number,
): Selection {
  const groups = Map.groupBy(confirmedIn(findings), ({ kind, place }) =>
    JSON.stringify([kind, place.path, place.side, place.from, place.to]),
  );
  const single = [...groups.values()].map((group) => group.reduce(merge));
  return {
    shown: single.slice(0, most),
    leftOut: Math.max(0, single.length - most),
  };
}

/**
 * Nobody but a model could tell whether two texts about the same lines mean the same defect. So what
 * the second one says stays, below the first.
 */
function merge(first: Finding, repeat: Finding): Finding {
  const said = first.problem.untrusted;
  const more = repeat.problem.untrusted;
  return said.includes(more)
    ? first
    : { ...first, problem: { untrusted: `${said}\n${more}` } };
}
