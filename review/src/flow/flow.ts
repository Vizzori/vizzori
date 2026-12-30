/**
 * Why a run gave less than it was asked for, or nothing. A program says it, never an agent. `broke`:
 * somebody it needs did not answer. `pause`: they answered, and asked to come back later.
 */
export const CAUSES = [
  "broke",
  "pause",
  "refused",
  "limit",
  "unreadable",
] as const;
export type Cause = (typeof CAUSES)[number];

/** Which limit a run reached. `task-time` is that of the whole task. */
export const LIMITS = [
  "turns",
  "time",
  "money",
  "session",
  "task-time",
] as const;
export type LimitKind = (typeof LIMITS)[number];

/** What an agent can say it was missing. Everything else counts as "other". */
export const MISSING = [
  "file",
  "previous-version",
  "intent",
  "run",
  "whole-repository",
  "other-repository",
  "other",
] as const;
export type Missing = (typeof MISSING)[number];

export type Verdict = "confirmed" | "refuted" | "unsure";

/** What a rule can be about. */
export type When = Cause | "missing" | "unsure";

/** One thing the core learned from a run. */
export interface Fact {
  readonly when: When;
  /** Which limit, what was missing, or the kind of what was judged. */
  readonly about: string | undefined;
}

/** The same agent does the same work once more, and is told nothing of the first time. */
type Again = "repeat";

/**
 * An end. `go-on` takes the answer as it is, `record` keeps a finding out of the message, and `fail`
 * says that it did not happen.
 */
type End = "go-on" | "record" | "fail";

export type Reaction = Again | End;

export interface Rule {
  readonly when: When;
  /** Without it: everything no other rule names. */
  readonly about?: readonly string[];
  /**
   * In their order. Each is tried only when the one before did not help. The last is an end, and
   * none is tried more than twice.
   */
  readonly do:
    readonly [End] | readonly [Again, End] | readonly [Again, Again, End];
}

/** One of several equal parts of a step. What it is, only the flow knows. */
export interface Item {
  readonly item: string;
  /** Of which kind it is, for rules that are about a kind. */
  readonly about?: string;
}

/** Where the equal parts of a step come from. */
export type Each =
  /** A list of the settings, such as the reviewers. */
  | { readonly list: string }
  /** What an earlier step handed on, such as the findings. */
  | { readonly step: string };

export interface Step {
  readonly id: string;
  readonly by: "agent" | "tool" | "publish";
  /** A run for each of these. Without it: one run. */
  readonly each?: Each;
  /** The share of the money that the steps before this one cannot use, as one part of so many. */
  readonly keep?: number;
  /** Runs although a step before it failed. */
  readonly always?: boolean;
  /** Its answer has a verdict in it. From any other step a verdict counts for nothing. */
  readonly judges?: boolean;
  /** What a person can choose about it, by the names of the settings. */
  readonly settings?: readonly string[];
  /** Where it differs from what the core does by itself. */
  readonly rules?: readonly Rule[];
}

/** The plan of one kind of work: its steps in their order. */
export interface Flow {
  readonly name: string;
  readonly version: number;
  readonly steps: readonly Step[];
}
