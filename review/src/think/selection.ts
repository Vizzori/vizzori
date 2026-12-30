import { placesOf, type Place, type Selected } from "../finding/finding.ts";
import { identityOf } from "../finding/identity.ts";
import type { UntrustedText } from "../finding/untrusted.ts";
import type { Change } from "../git/change/change.ts";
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
  { most, change }: { readonly most: number; readonly change: Change },
): Selection {
  const groups = Map.groupBy(confirmedIn(findings), (finding) =>
    identityOf(finding, change),
  );
  const single = [...groups.values()].map((group) =>
    group
      .map((finding): Selected => ({ ...finding, alsoAt: [] }))
      .reduce(merge),
  );
  return { shown: single.slice(0, most), leftOut: single.slice(most) };
}

/**
 * Nobody but a model could tell whether two texts about the same lines mean the same defect. So what
 * the second one says stays, below the first.
 */
function merge(first: Selected, repeat: Selected): Selected {
  return {
    ...first,
    problem: joined(first.problem, repeat.problem),
    failure: joined(first.failure, repeat.failure),
    consequence: joined(first.consequence, repeat.consequence),
    alsoAt: placesOf(first).some((place) => isSame(place, repeat.place))
      ? first.alsoAt
      : [...first.alsoAt, repeat.place],
  };
}

const joined = (first: UntrustedText, more: UntrustedText): UntrustedText =>
  first.untrusted.includes(more.untrusted)
    ? first
    : { untrusted: `${first.untrusted}\n${more.untrusted}` };

const isSame = (one: Place, other: Place): boolean =>
  one.side === other.side && one.from === other.from && one.to === other.to;
