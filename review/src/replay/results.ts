import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  KINDS,
  LEVELS,
  SIDES,
  VERDICTS,
  type Finding,
} from "../finding/finding.ts";
import type { UntrustedText } from "../finding/untrusted.ts";
import {
  confirmedIn,
  happened,
  type Outcome,
  type Verification,
} from "../record/record.ts";
import { settingsOf, type ReviewerDefinition } from "../reviewer/definition.ts";
import {
  fits,
  listOf,
  objectOf,
  oneOf,
  TEXT,
  WHOLE_NUMBER,
  type Shape,
} from "../shape/shape.ts";
import { isAbsent, parseJson, shortName } from "./files.ts";

/** What a replay needs to know of one run. */
export interface PastRun {
  /** As its file has it. */
  readonly number: number;
  readonly base: string;
  readonly head: string;
  readonly happened: boolean;
  /** Those the second agent confirmed. */
  readonly findings: readonly Finding[];
  /** What it made of each proposed finding. */
  readonly verdicts: readonly Verification["kind"][];
  readonly microDollars: number;
  readonly costKnown: boolean;
}

/** Runs of one pull request, and the number the next one gets. */
export interface PastRuns {
  readonly runs: readonly PastRun[];
  readonly next: number;
}

/**
 * Every reviewer has a folder of its own for results. With another word in its task, another model
 * or another limit it is another reviewer, so what two of them found is never counted together.
 */
export function folderFor(
  definition: ReviewerDefinition,
  instructionsHash: string,
): string {
  const settings = settingsOf(definition);
  const name = shortName([settings, instructionsHash]);
  return `${settings.id}-${settings.model}-${settings.effort}-${name}`;
}

export function fileFor(id: string, number: number): string {
  return `${id}-${number}.json`;
}

/** Throws for a result that cannot be read: to pass over it would mean to pay for it again. */
export async function readPastRuns(
  folder: string,
  id: string,
): Promise<PastRuns> {
  const names = await readdir(folder).catch((error: unknown) => {
    if (isAbsent(error)) return [];
    throw error;
  });
  const runs: PastRun[] = [];
  let next = 1;
  for (const name of names) {
    // The number keeps apart `a-1`, the first run of `a`, and `a-1-1`, the first run of `a-1`.
    const [, owner, number, unfinished] =
      /^(.+)-(\d+)\.json(\.unfinished)?$/.exec(name) ?? [];
    if (owner !== id) continue;
    next = Math.max(next, Number(number) + 1);
    if (unfinished !== undefined) continue;
    const file = join(folder, name);
    const run = readRun(await readFile(file, "utf8"), Number(number));
    if (run === undefined)
      throw new Error(`${file} cannot be read. Move it away, or repair it.`);
    runs.push(run);
  }
  return { runs, next };
}

/** The fields of a record we count with. Whatever else it holds is for a person. */
interface Counted {
  readonly format: 2;
  readonly base: string;
  readonly head: string;
  readonly outcome: { readonly kind: Outcome["kind"] };
  readonly findings: readonly {
    readonly finding: Finding;
    readonly verification: Pick<Verification, "kind">;
  }[];
  readonly microDollars: number;
  readonly costKnown: boolean;
}

export function runOf(record: Counted, number: number): PastRun {
  const { base, head, outcome, findings, microDollars, costKnown } = record;
  return {
    number,
    base,
    head,
    happened: happened(outcome.kind),
    findings: confirmedIn(findings),
    verdicts: findings.map(({ verification }) => verification.kind),
    microDollars,
    costKnown,
  };
}

const UNTRUSTED = objectOf<UntrustedText>({ untrusted: TEXT });

const OUTCOME = oneOf(["done", "nothing to review", "stopped", "failed"]);
const VERIFICATION = oneOf([...VERDICTS, "not verified"]);

const FINDING = objectOf<Finding>({
  place: objectOf({
    path: TEXT,
    side: oneOf(SIDES),
    from: WHOLE_NUMBER,
    to: WHOLE_NUMBER,
  }),
  kind: oneOf(KINDS),
  severity: oneOf(LEVELS),
  confidence: oneOf(LEVELS),
  problem: UNTRUSTED,
  failure: UNTRUSTED,
  consequence: UNTRUSTED,
});

const COUNTED: Shape<Counted> = {
  format: { called: "2", holds: (value): value is 2 => value === 2 },
  base: TEXT,
  head: TEXT,
  outcome: {
    called: "an outcome",
    holds: (value): value is Counted["outcome"] =>
      OUTCOME.holds(fieldsOf(value).get("kind")),
  },
  findings: listOf(
    objectOf({
      finding: FINDING,
      verification: {
        called: "a verification",
        holds: (value): value is Pick<Verification, "kind"> =>
          VERIFICATION.holds(fieldsOf(value).get("kind")),
      },
    }),
  ),
  microDollars: {
    called: "a whole number",
    holds: (value): value is number =>
      typeof value === "number" && Number.isSafeInteger(value) && value >= 0,
  },
  costKnown: {
    called: "true or false",
    holds: (value): value is boolean => typeof value === "boolean",
  },
};

function readRun(text: string, number: number): PastRun | undefined {
  const all = fieldsOf(parseJson(text));
  const counted = Object.fromEntries(
    Object.keys(COUNTED).map((name) => [name, all.get(name)]),
  );
  return fits(counted, COUNTED) ? runOf(counted, number) : undefined;
}

function fieldsOf(value: unknown): ReadonlyMap<string, unknown> {
  return new Map(
    typeof value === "object" && value !== null ? Object.entries(value) : [],
  );
}
