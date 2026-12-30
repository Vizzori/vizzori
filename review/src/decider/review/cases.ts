import type { Flow } from "../../flow/flow.ts";
import {
  branchOf,
  nameOf,
  type Entry,
  type Outcome,
  type Run,
  type Terms,
} from "../../flow/journal.ts";
import { play, type Played } from "../../flow/play.ts";
import { contentsOf, type Contents } from "./contents.ts";
import { REVIEW, REVIEWERS } from "./flow.ts";
import { selectIn, sortIn } from "./programs.ts";
import { PAUSES_MS } from "./terms.ts";

/** How agents answer in a story that is told before it happens. */
export interface Case {
  /**
   * By the name of a branch, or of a step for all of its branches: the ends of its runs, in their
   * order. When more is asked than is here, the last one comes again.
   */
  readonly ends: Readonly<Record<string, readonly Outcome[]>>;
  /** In place of the money of the task. */
  readonly microDollars?: number;
  /** A newer commit is there as soon as this run is planned. */
  readonly newerCommitAt?: string;
  /** A person stops the review as soon as this run is planned. */
  readonly stoppedAt?: string;
}

const LOOKED = { status: "ok", microDollars: 400_000 } as const;
const JUDGED = { status: "ok", microDollars: 100_000 } as const;

const found = (
  by: string,
  item: string,
  about = "correctness",
  number = 1,
) => ({
  ...LOOKED,
  handed: [{ item, about, from: [`look.${by}/${number}`] }],
});

const NOTHING: Outcome = LOOKED;
/**
 * The model did not answer, and whoever asked it knows that nothing was spent. Without that the whole
 * limit would count, and there would be no money left for another try.
 */
const SILENT: Outcome = {
  status: "failed",
  cause: "broke",
  microDollars: 0,
};
const BUG = { "look.bugs": [found("bugs", "f1")] };
const UNSURE = { ...JUDGED, verdict: "unsure" } as const;

/** They come with the release, and the tests of the core lead a task through each of them. */
export const CASES = {
  "all-well": { ends: BUG },
  "verifier-unsure": { ends: { ...BUG, verify: [UNSURE] } },
  "security-unsure": {
    ends: {
      "look.bugs": [found("bugs", "f1", "security")],
      verify: [UNSURE],
    },
  },
  "security-over-the-limit": {
    ends: {
      "look.bugs": [
        {
          ...LOOKED,
          handed: ["f1", "f2", "f3", "f4", "f5", "f6"].map((item) => ({
            item,
            about: item === "f6" ? "security" : "correctness",
            from: ["look.bugs/1"],
          })),
        },
      ],
    },
  },
  "security-outside-the-diff": {
    ends: {
      "look.bugs": [found("bugs", "f1", "security")],
      sort: [
        {
          status: "ok",
          microDollars: 0,
          left: [{ item: "f1", why: "outside the diff" }],
        },
      ],
    },
  },
  "sort-breaks-after-security": {
    ends: {
      "look.bugs": [found("bugs", "f1", "security")],
      sort: [SILENT],
    },
  },
  "file-missing": {
    ends: { ...BUG, verify: [{ ...UNSURE, missing: ["file"] }] },
  },
  "previous-version-missing": {
    ends: {
      "look.bugs": [{ ...found("bugs", "f1"), missing: ["previous-version"] }],
    },
  },
  "whole-repository-needed": {
    ends: { "look.bugs": [{ ...NOTHING, missing: ["whole-repository"] }] },
  },
  "reviewer-silent": { ends: { ...BUG, "look.naming": [SILENT] } },
  "no-reviewer-answers": { ends: { look: [SILENT] } },
  "nobody-answers-for-a-while": {
    ends: {
      "look.bugs": [SILENT, SILENT, found("bugs", "f1", "correctness", 3)],
      "look.naming": [SILENT, SILENT, NOTHING],
    },
  },
  "price-not-known": {
    ends: {
      ...BUG,
      "look.naming": [
        { ...SILENT, microDollars: undefined },
        { ...SILENT, microDollars: undefined },
        NOTHING,
      ],
    },
  },
  "session-too-long": {
    ends: {
      "look.bugs": [
        {
          ...found("bugs", "f1"),
          status: "partial",
          cause: "limit",
          about: "session",
        },
      ],
    },
  },
  "money-ends": {
    ends: {
      "look.bugs": [
        {
          ...LOOKED,
          handed: ["f1", "f2", "f3"].map((item) => ({
            item,
            about: "correctness",
            from: ["look.bugs/1"],
          })),
        },
      ],
      verify: [{ ...JUDGED, microDollars: 300_000, verdict: "confirmed" }],
    },
    microDollars: 1_500_000,
  },
  "newer-commit": { ends: BUG, newerCommitAt: "look.naming/1" },
  "person-stops-after-security": {
    ends: { "look.bugs": [found("bugs", "f1", "security")] },
    stoppedAt: "sort/1",
  },
} as const satisfies Readonly<Record<string, Case>>;

export type CaseName = keyof typeof CASES;

/** Two reviewers, and limits of about the size a review has. */
export const PLAYED_TERMS: Terms = {
  task: "played",
  flow: { name: REVIEW.name, version: REVIEW.version },
  microDollars: 4_000_000,
  microDollarsADay: 12_000_000,
  timeMs: 3_600_000,
  pausesMs: PAUSES_MS,
  askCostMs: 86_400_000,
  atOnce: 4,
  lists: { [REVIEWERS]: [{ item: "bugs" }, { item: "naming" }] },
  limits: {
    collect: { microDollars: 0, timeMs: 120_000 },
    look: { microDollars: 500_000, timeMs: 600_000 },
    sort: { microDollars: 0, timeMs: 60_000 },
    verify: { microDollars: 300_000, timeMs: 300_000 },
    select: { microDollars: 0, timeMs: 60_000 },
    message: { microDollars: 0, timeMs: 120_000 },
  },
};

const FINDINGS_SHOWN = 5;

/** Nobody has this id. */
export const PLAYED_PERSON = `p-${"0".repeat(32)}`;

/** What stands in for agents and programs. The two that only count do here what they always do. */
export function standInFor(told: Case): Played {
  const { newerCommitAt, stoppedAt } = told;
  return {
    answer: (run, journal) => endIn(told, run, journal),
    stop: (journal) => {
      const planned = journal.flatMap((entry) =>
        entry.kind === "planned" ? [nameOf(entry.run)] : [],
      );
      if (newerCommitAt !== undefined && planned.includes(newerCommitAt))
        return { by: "a newer task" };
      if (stoppedAt !== undefined && planned.includes(stoppedAt))
        return { by: "a person", person: PLAYED_PERSON };
      return undefined;
    },
  };
}

function endIn({ ends }: Case, run: Run, journal: readonly Entry[]): Outcome {
  const told = ends[branchOf(run)] ?? ends[run.step] ?? [];
  return told[run.number - 1] ?? told.at(-1) ?? byItself(run, journal);
}

function byItself({ step }: Run, journal: readonly Entry[]): Outcome {
  switch (step) {
    case "look":
      return NOTHING;
    case "sort":
      return sortIn(journal);
    case "verify":
      return { ...JUDGED, verdict: "confirmed" };
    case "select":
      return selectIn(journal, FINDINGS_SHOWN);
    default:
      return { status: "ok", microDollars: 0 };
  }
}

export interface PlayedCase {
  /** So that nobody takes it for a task. */
  readonly played: true;
  readonly journal: readonly Entry[];
  readonly message: Contents;
}

/** What the core would do. Nothing is written and nobody is asked. */
export function playCase(
  told: Case,
  { flow = REVIEW, terms = PLAYED_TERMS }: { flow?: Flow; terms?: Terms } = {},
): PlayedCase {
  const journal = play(flow, begunBy(told, terms), standInFor(told));
  return { played: true, journal, message: contentsOf(journal) };
}

export const begunBy = (
  { microDollars }: Case,
  terms: Terms,
): readonly Entry[] => [
  {
    kind: "begun",
    terms: { ...terms, microDollars: microDollars ?? terms.microDollars },
  },
];
