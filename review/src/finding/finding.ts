import type { UntrustedText } from "./untrusted.ts";

/** What a finding can be about. A reviewer may report some of these, and nothing else. */
export const KINDS = [
  "correctness",
  "error-handling",
  "security",
  "data-loss",
  "concurrency",
] as const;
export type Kind = (typeof KINDS)[number];

/** A person hears that there was a finding of these kinds, even when nobody confirmed it. */
export const NEVER_SILENT: readonly Kind[] = ["security", "data-loss"];

export const LEVELS = ["high", "medium", "low"] as const;
export type Level = (typeof LEVELS)[number];

export const SIDES = ["new", "old"] as const;

/** Lines of one file. A removed line exists only on the old side, and has its number there. */
export interface Place {
  readonly path: string;
  readonly side: (typeof SIDES)[number];
  readonly from: number;
  readonly to: number;
}

interface Claim {
  readonly place: Place;
  readonly severity: Level;
  /** How sure the reviewer is. It is recorded and decides nothing. */
  readonly confidence: Level;
  readonly problem: UntrustedText;
  readonly consequence: UntrustedText;
}

/** What a reviewer says. Nobody has checked it. */
export interface Proposal extends Claim {
  readonly kind: string;
  readonly failure: UntrustedText | undefined;
}

/** A proposal of a kind that may be reported, about lines of the diff, that says how the code fails. */
export interface Finding extends Claim {
  readonly kind: Kind;
  /** The input or the state that leads to wrong behaviour. */
  readonly failure: UntrustedText;
}

/** A finding as people see it, once for each defect. */
export interface Selected extends Finding {
  /** Other places in the file where the same lines are, with the same finding about them. */
  readonly alsoAt: readonly Place[];
}

export const placesOf = ({ place, alsoAt }: Selected): readonly Place[] => [
  place,
  ...alsoAt,
];

/** The most severe first and, within a severity, in the order of files and lines. */
export function byRank(one: Finding, other: Finding): number {
  return (
    LEVELS.indexOf(one.severity) - LEVELS.indexOf(other.severity) ||
    compare(one.place.path, other.place.path) ||
    one.place.from - other.place.from ||
    one.place.to - other.place.to
  );
}

/** As git orders names. The language of the computer has no say in it. */
function compare(one: string, other: string): number {
  if (one === other) return 0;
  return one < other ? -1 : 1;
}

/** What the second agent can say about a finding. */
export const VERDICTS = ["confirmed", "refuted", "unsure"] as const;
export type Verdict = (typeof VERDICTS)[number];

/** A finding of which a field is missing or is not what it must be. */
export interface Unreadable {
  /** The word of the model, if it wrote one. */
  readonly kind: string | undefined;
  readonly detail: string;
}

/** What plain code dropped, before anybody checked it. */
export type Dropped =
  | {
      readonly proposal: Proposal;
      readonly why: "another kind" | "outside the diff" | "no failure named";
    }
  | { readonly proposal: Unreadable; readonly why: "cannot be read" };
