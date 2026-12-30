import type {
  Cause,
  Item,
  LimitKind,
  Missing,
  Reaction,
  Verdict,
  When,
} from "./flow.ts";

/** One start of one agent or program: the step, which of its equal parts, and the number. */
export interface Run {
  readonly step: string;
  readonly item: string | undefined;
  readonly number: number;
}

/** A run by its name: `verify.f1/2`. */
export function nameOf({ step, item, number }: Run): string {
  return `${branchOf({ step, item })}/${number}`;
}

export function branchOf({ step, item }: Omit<Run, "number">): string {
  return item === undefined ? step : `${step}.${item}`;
}

/** Something a step hands on, and the runs that found it. */
export interface Handed extends Item {
  readonly from: readonly string[];
}

/** Something a step does not hand on, and why. */
export interface LeftOut {
  readonly item: string;
  readonly why: string;
}

/** Where the words of an agent, code and names of files are. They can be deleted, and this stays. */
export interface Kept {
  readonly record: string;
  /** Of the record, in hexadecimal: whether it is still the one that was written. */
  readonly sha256: string;
}

/** Money is in millionths of a dollar. */
export interface Spent {
  readonly kept?: Kept;
  /** Undefined when nobody can say. Then the whole limit counts. */
  readonly microDollars: number | undefined;
}

interface Came extends Spent {
  /** What the agent says it was missing. */
  readonly missing?: readonly Missing[];
  /** Only from an agent that judges. */
  readonly verdict?: Verdict;
  readonly handed?: readonly Handed[];
  readonly left?: readonly LeftOut[];
  /** What a program did, in a few numbers. */
  readonly numbers?: Readonly<Record<string, number>>;
}

/** How a run ended. Text of an agent, code and names of files are not here but where `kept` says. */
export type Outcome =
  | (Came & { readonly status: "ok" })
  | (Came & {
      readonly status: "partial";
      readonly cause: Cause;
      /** Which limit it was, when it was one. */
      readonly about?: LimitKind;
    })
  | (Spent & {
      readonly status: "failed";
      readonly cause: Cause;
      /** Which limit it was, when it was one. */
      readonly about?: LimitKind;
    })
  | (Spent & {
      readonly status: "cancelled";
      /** Nobody answered when it was told to stop, so it may still work and spend. */
      readonly stop?: "not confirmed";
    })
  /** Nobody can say any more what became of it, for example after a restart. */
  | (Spent & {
      readonly status: "lost";
      /** The core itself was started again, and whoever did the work was gone with the old one. */
      readonly by?: "a restart";
    });

/**
 * Its turn in the flow, a restart, another try of the whole task, a stop that has to be told, or the
 * fact that the run before it ended with.
 */
export type Because = "flow" | "restart" | "another try" | "stopped" | When;

export type Stopped =
  | { readonly by: "a newer task" }
  /** A new release does not have the flow any more that the task began with. */
  | { readonly by: "an update" }
  /** `person` is an id that says nothing about them. Whose it is can be deleted elsewhere. */
  | { readonly by: "a person"; readonly person: string };

export type End = "ok" | "partial" | "failed" | "stopped";

/** The most one run may use. */
export interface Limit {
  readonly microDollars: number;
  readonly timeMs: number;
}

/** Who wrote a rule: the flow, or nobody, and then it is what the core does by itself. */
export type Level = "flow" | "default";

/** What a task begins with. It does not change while the task goes on. */
export interface Terms {
  readonly task: string;
  readonly flow: { readonly name: string; readonly version: number };
  readonly microDollars: number;
  /** For all tasks about the same subject together, such as a pull request with all its commits. */
  readonly microDollarsADay: number;
  /** The most time in which something of it is at work. No pause counts, and no time without a core. */
  readonly timeMs: number;
  /**
   * Before each further try of what failed for a reason that can pass. Without any there is one try.
   */
  readonly pausesMs: readonly number[];
  /**
   * So long the core asks what a run cost that failed because somebody did not answer. After that its
   * whole limit counts as spent, so that the wait for the next try has an end.
   */
  readonly askCostMs: number;
  /** How many runs go on at the same time. */
  readonly atOnce: number;
  /** By the name of a branch, such as `look.bugs`, or of a step, for all of its branches. */
  readonly limits: Readonly<Record<string, Limit>>;
  /** The lists of the settings, by name, in the order in which they are paid. */
  readonly lists: Readonly<Record<string, readonly Item[]>>;
}

/** What is worked on, and what began it. */
export interface Origin {
  /** The code host, such as code.example. */
  readonly host: string;
  /** By the identifier the code host gives it, and not by its name. */
  readonly repository: string;
  /** What it is about in there, such as pull-42. */
  readonly subject: string;
  /** In which state, such as the hash of a commit. */
  readonly version: string;
  /** By the name of what looks for work, such as round. */
  readonly trigger: string;
  /** Who asked for it, when somebody did, as in `Stopped`. */
  readonly person?: string;
  /** Whose money it is. Without it: there are no teams yet. */
  readonly team?: string;
}

/** Why something was not started. Entries stay for good, so a reason is only ever added. */
export const WHY_NOT = [
  "no money",
  "failed runs hold its money",
  "no time",
  "a step before it failed",
  "stopped",
  "nobody is on",
  "the settings have no list for it",
  "the settings have no limit for it",
  "another step cannot start",
] as const;
export type WhyNot = (typeof WHY_NOT)[number];

export interface NotStarted {
  readonly kind: "not started";
  readonly step: string;
  /** Without it: the whole step. */
  readonly item: string | undefined;
  readonly from: readonly string[];
  readonly why: WhyNot;
  /** When it can never start with these settings: what one run may cost, and the most there is for it. */
  readonly money?: { readonly needs: number; readonly most: number };
}

/** What was decided and what came out, in this order. Entries are only added. */
export type Entry =
  | {
      readonly kind: "begun";
      readonly terms: Terms;
      /** Missing only in what is played: nobody works on anything there. */
      readonly origin?: Origin;
    }
  /** Written before the run is started. */
  | {
      readonly kind: "planned";
      readonly run: Run;
      /** The runs it grew out of, by name. */
      readonly from: readonly string[];
      readonly because: Because;
      /** Its money is set aside from that of the task until the run ends. */
      readonly limit: Limit;
    }
  | { readonly kind: "ended"; readonly run: Run; readonly outcome: Outcome }
  /**
   * What a run cost, learned after its end: nothing when it never came so far that it could spend.
   * Undefined when nobody can say it. Then its whole limit is spent.
   */
  | {
      readonly kind: "priced";
      readonly run: Run;
      readonly microDollars: number | undefined;
    }
  /** What follows the answer of a run, by which place in which rule. */
  | {
      readonly kind: "reacted";
      readonly run: Run;
      readonly when: When;
      readonly about: string | undefined;
      readonly rule: Level;
      readonly place: number;
      readonly do: Reaction;
    }
  | NotStarted
  /** Something failed for a reason that can pass. It is tried again after a pause. */
  | {
      readonly kind: "waits";
      readonly next: number;
      readonly pauseMs: number;
    }
  | { readonly kind: "another try"; readonly number: number }
  /** Its time is used up. No agent works any more, and the programs tell what there is. */
  | { readonly kind: "out of time" }
  /** A result of a run that another one has replaced. It counts for nothing. */
  | { readonly kind: "too late"; readonly run: Run }
  | { readonly kind: "stopped"; readonly stopped: Stopped }
  | {
      readonly kind: "closed";
      readonly end: End;
      /** Something in it failed for a reason that can pass, so whoever asks again later may get more. */
      readonly cause?: "can pass";
    };
