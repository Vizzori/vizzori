import {
  KINDS,
  LEVELS,
  SIDES,
  VERDICTS,
  type Dropped,
  type Finding,
  type Place,
  type Selected,
} from "../finding/finding.ts";
import { NEEDS, type Missing } from "../finding/missing.ts";
import type { UntrustedText } from "../finding/untrusted.ts";
import { isCommitSha, type CommitSha } from "../git/commit.ts";
import { isRepoPath, type RepoPath } from "../git/path.ts";
import type { Stop } from "../model/meter.ts";
import {
  anyOf,
  atLeast,
  listOf,
  maybe,
  objectOf,
  oneOf,
  parseJson,
  TEXT,
  WHOLE_NUMBER,
  type Check,
  type Shape,
} from "../shape/shape.ts";
import type { RunRecord, Stopped, Verification, WhyNot } from "./record.ts";

/** What a program does with a stored record: it counts, or tells somebody. The rest is for a person. */
export type Told = Pick<
  RunRecord,
  | "format"
  | "startedAt"
  | "base"
  | "head"
  | "outcome"
  | "files"
  | "findings"
  | "selection"
  | "missing"
  | "maskedKeys"
  | "masked"
  | "microDollars"
  | "costKnown"
  | "tookMs"
> & {
  readonly settings: Pick<
    RunRecord["settings"],
    "id" | "model" | "paths" | "maxFindings" | "limits"
  > & {
    /** Records from before 2026-12-31 do not say it. There it was the one with the same name. */
    readonly uses?: string | undefined;
    /** Nor do older ones say this. */
    readonly closedPaths?: readonly string[] | undefined;
  };
  readonly sources: Pick<RunRecord["sources"], "file"> & {
    readonly mode: Pick<RunRecord["sources"]["mode"], "from">;
  };
  readonly dropped: readonly (Pick<Dropped, "why"> & {
    /** The word of a model. It may be no kind of ours. */
    readonly proposal: { readonly kind?: string | undefined };
  })[];
};

/** Nothing when it is no record, or one of another format. */
export function readRecord(text: string): Told | undefined {
  const record = parseJson(text);
  return TOLD.holds(record) ? record : undefined;
}

const COMMIT: Check<CommitSha> = {
  called: "the full name of a commit",
  holds: (value): value is CommitSha =>
    typeof value === "string" && isCommitSha(value),
};

export const COUNT: Check<number> = {
  called: "a whole number",
  holds: (value): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0,
};

const TIME: Check<string> = {
  called: "a time",
  holds: (value): value is string =>
    typeof value === "string" && Number.isFinite(Date.parse(value)),
};

const YES_OR_NO: Check<boolean> = {
  called: "true or false",
  holds: (value): value is boolean => typeof value === "boolean",
};

/** One of the names. A name that is missing here, or too many, does not compile. */
function nameIn<T extends string>(names: Readonly<Record<T, true>>): Check<T> {
  return {
    called: `one of ${Object.keys(names).join(", ")}`,
    holds: (value): value is T =>
      typeof value === "string" && Object.hasOwn(names, value),
  };
}

const UNTRUSTED = objectOf<UntrustedText>({ untrusted: TEXT });

const PLACE = objectOf<Place>({
  path: TEXT,
  side: oneOf(SIDES),
  from: WHOLE_NUMBER,
  to: WHOLE_NUMBER,
});

const FINDING_FIELDS: Shape<Finding> = {
  place: PLACE,
  kind: oneOf(KINDS),
  severity: oneOf(LEVELS),
  confidence: oneOf(LEVELS),
  problem: UNTRUSTED,
  failure: UNTRUSTED,
  consequence: UNTRUSTED,
};

const FINDING = objectOf(FINDING_FIELDS);

export const SELECTED = objectOf<Selected>({
  ...FINDING_FIELDS,
  alsoAt: listOf(PLACE),
});

const REPO_PATH: Check<RepoPath> = {
  called: "a path in the repository",
  holds: (value): value is RepoPath =>
    typeof value === "string" && isRepoPath(value),
};

const MISSING = objectOf<Missing>({
  what: oneOf(NEEDS),
  path: maybe(REPO_PATH),
  why: UNTRUSTED,
});

const STOPPED = atLeast<Stopped>({
  kind: oneOf(["stopped"]),
  by: nameIn<Stop>({ cancelled: true, turns: true, time: true, money: true }),
  onlyRead: maybe(YES_OR_NO),
});

type Failed = Extract<WhyNot, { readonly kind: "failed" }>;

const FAILED = atLeast<Failed>({
  kind: oneOf(["failed"]),
  reason: nameIn<Failed["reason"]>({
    "no answer": true,
    "asked too often": true,
    "budget spent": true,
    "pass closed": true,
    "request refused": true,
    "model refused": true,
    "answer cut": true,
    "answer unreadable": true,
    "no price": true,
    "no common commit": true,
    "too large": true,
    "something broke": true,
  }),
  detail: TEXT,
});

const VERIFICATION: Check<Verification> = anyOf(
  atLeast<Exclude<Verification, { readonly kind: "not verified" }>>({
    kind: oneOf(VERDICTS),
    why: UNTRUSTED,
    answeredBy: TEXT,
  }),
  atLeast<Extract<Verification, { readonly kind: "not verified" }>>({
    kind: oneOf(["not verified"]),
    because: anyOf(STOPPED, FAILED),
  }),
);

const NAMES = listOf(TEXT);

const TOLD: Check<Told> = atLeast<Told>({
  format: { called: "4", holds: (value): value is 4 => value === 4 },
  startedAt: TIME,
  base: COMMIT,
  head: COMMIT,
  settings: atLeast({
    id: TEXT,
    uses: maybe(TEXT),
    model: TEXT,
    paths: NAMES,
    closedPaths: maybe(NAMES),
    maxFindings: WHOLE_NUMBER,
    limits: objectOf({
      turns: WHOLE_NUMBER,
      timeMs: WHOLE_NUMBER,
      microDollars: WHOLE_NUMBER,
    }),
  }),
  sources: atLeast({
    file: maybe(COMMIT),
    mode: atLeast({
      from: oneOf([
        "release",
        "service settings",
        "settings file",
        "ceiling",
        "command line",
      ]),
    }),
  }),
  outcome: anyOf(
    atLeast({ kind: oneOf(["done"]), answeredBy: TEXT }),
    atLeast({ kind: oneOf(["nothing to review"]) }),
    atLeast({ kind: oneOf(["off"]) }),
    STOPPED,
    FAILED,
  ),
  files: atLeast({
    changed: NAMES,
    leftOut: NAMES,
    closed: maybe(NAMES),
    closedInDoubt: maybe(COUNT),
    closedAsked: maybe(NAMES),
    read: NAMES,
    stoppedEarly: maybe(YES_OR_NO),
  }),
  findings: listOf(atLeast({ finding: FINDING, verification: VERIFICATION })),
  selection: atLeast({ shown: listOf(SELECTED), leftOut: listOf(SELECTED) }),
  dropped: listOf(
    atLeast({
      why: oneOf([
        "another kind",
        "outside the diff",
        "no failure named",
        "cannot be read",
      ]),
      proposal: atLeast({ kind: maybe(TEXT) }),
    }),
  ),
  missing: maybe(listOf(MISSING)),
  maskedKeys: maybe(COUNT),
  masked: maybe(
    listOf(atLeast({ path: TEXT, side: oneOf(SIDES), line: WHOLE_NUMBER })),
  ),
  microDollars: COUNT,
  costKnown: YES_OR_NO,
  tookMs: COUNT,
});
