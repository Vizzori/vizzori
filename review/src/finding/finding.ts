/** What a finding can be about. A reviewer may report some of these, and nothing else. */
export const KINDS = [
  "correctness",
  "error-handling",
  "security",
  "data-loss",
  "concurrency",
] as const;
export type Kind = (typeof KINDS)[number];

export const LEVELS = ["high", "medium", "low"] as const;
export type Level = (typeof LEVELS)[number];

/**
 * Text that a model or a stranger wrote. It may hold a command, a mention or a key, so it is not a
 * plain string: whoever prints it has to open it, and decides there how it becomes safe.
 */
export interface UntrustedText {
  readonly untrusted: string;
}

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
