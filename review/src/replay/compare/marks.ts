import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseDocument, stringify } from "yaml";
import { SIDES, type Finding, type Place } from "../../finding/finding.ts";
import { showInvisible } from "../../finding/untrusted.ts";
import {
  fits,
  listOf,
  objectOf,
  oneOf,
  problemWith,
  TEXT,
  WHOLE_NUMBER,
  type Check,
  type Shape,
} from "../../shape/shape.ts";
import { isAbsent, shortName } from "../files.ts";
import type { KnownBug } from "../set.ts";

/** What a person says about a finding. */
export type Verdict =
  | { readonly kind: "bug"; readonly number: number }
  | { readonly kind: Opinion };

/** What a person thinks of a finding that is none of the known bugs. */
const OPINIONS = ["worth fixing", "not worth fixing", "there before"] as const;

export type Opinion = (typeof OPINIONS)[number];

/** A finding that waits for a person, or has its verdict. */
export interface Mark {
  /** The name of the finding. */
  readonly finding: string;
  readonly pullRequest: string;
  readonly place: Place;
  readonly problem: string;
  readonly failure: string;
  readonly consequence: string;
  /** How the bugs fail that were known when it was written, in the order of the set. */
  readonly knownBugs: readonly string[];
  /** Numbers of known bugs it may be. */
  readonly maybe: readonly number[];
  readonly verdict: Verdict | undefined;
}

type Written = Omit<Mark, "verdict"> & {
  readonly verdict: string | null | undefined;
};

/** The same words about the same lines are the same finding, whichever run or reviewer wrote them. */
export function nameOf(pullRequest: string, finding: Finding): string {
  const { place, problem, failure, consequence } = finding;
  const { path, side, from, to } = place;
  const texts = [problem, failure, consequence].map((one) => one.untrusted);
  return shortName([pullRequest, path, side, from, to, ...texts]);
}

export function marksFileIn(set: string): string {
  return join(set, "marks.yaml");
}

export type ReadMarks =
  | { readonly ok: true; readonly marks: readonly Mark[] }
  | { readonly ok: false; readonly problems: readonly string[] };

/** What a person wrote, seen from the set as it is now. Every mistake is told at once. */
export async function readMarks(
  file: string,
  set: readonly { readonly id: string; readonly bugs: readonly KnownBug[] }[],
): Promise<ReadMarks> {
  const document = parseDocument(await textOf(file));
  const [mistake] = [...document.errors, ...document.warnings];
  if (mistake !== undefined)
    return { ok: false, problems: [`${file}: ${mistake.message}`] };
  // Nothing but comments is no list, and no mistake.
  const items: unknown = document.toJS() ?? [];
  if (!Array.isArray(items))
    return { ok: false, problems: [`${file}: it is not a list`] };

  const marks: Mark[] = [];
  const problems: string[] = [];
  for (const [at, item] of items.entries()) {
    const where = `${file}: mark ${at + 1}`;
    if (!fits(item, WRITTEN)) {
      problems.push(`${where}: ${problemWith(item, WRITTEN) ?? "unreadable"}`);
      continue;
    }
    if (marks.some(({ finding }) => finding === item.finding))
      problems.push(`${where}: ${item.finding} is there twice`);
    const bugs = set.find(({ id }) => id === item.pullRequest)?.bugs;
    // Of a pull request that has left the set. It may come back.
    if (bugs === undefined) continue;
    const mark = inTodaysNumbers(item, bugs);
    if (typeof mark === "string") problems.push(`${where}: ${mark}`);
    else marks.push(mark);
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, marks };
}

/** Adds a mark at the end. What a person has written above it stays as it is, comments included. */
export async function addMark(file: string, mark: Mark): Promise<void> {
  const before = await textOf(file);
  // An editor may have taken the last line break away.
  const gap = before === "" ? HEAD : "\n";
  const { verdict: _verdict, ...rest } = mark;
  const text = stringify([rest], { lineWidth: 100 });
  await appendFile(file, `${gap}${text}  verdict: # ${CHOICE}\n`, {
    mode: 0o600,
  });
}

/** What is put into the mark. A person reads it in an editor, where some characters do not show. */
export function markOf(
  pullRequest: string,
  finding: Finding,
  about: Pick<Mark, "knownBugs" | "maybe">,
): Mark {
  const { place, problem, failure, consequence } = finding;
  return {
    finding: nameOf(pullRequest, finding),
    pullRequest,
    place,
    problem: showInvisible(problem.untrusted),
    failure: showInvisible(failure.untrusted),
    consequence: showInvisible(consequence.untrusted),
    ...about,
    verdict: undefined,
  };
}

const CHOICE = `${OPINIONS.join(", ")}, or bug and its number`;

const HEAD = `# Findings of the reviewer that a person has to look at. The replay adds them at the end, and reads
# what you write after "verdict:" when it is called again:
#   worth fixing       a defect the set does not know
#   not worth fixing   wrong, or too small
#   there before       true, but the change neither made it nor lets anybody reach it
#   bug 1              it is this one of the knownBugs, counted from 1
# "maybe" names the known bugs it may be.

`;

const VERDICT: Check<string | null | undefined> = {
  called: `${CHOICE}, or nothing`,
  holds: (value): value is string | null | undefined =>
    value === undefined || value === null || verdictOf(value) !== undefined,
};

function verdictOf(value: unknown): Verdict | undefined {
  const opinion = OPINIONS.find((one) => one === value);
  if (opinion !== undefined) return { kind: opinion };
  const [, number] = /^bug ([1-9]\d{0,2})$/.exec(String(value)) ?? [];
  return number === undefined
    ? undefined
    : { kind: "bug", number: Number(number) };
}

const WRITTEN: Shape<Written> = {
  finding: TEXT,
  pullRequest: TEXT,
  place: objectOf({
    path: TEXT,
    side: oneOf(SIDES),
    from: WHOLE_NUMBER,
    to: WHOLE_NUMBER,
  }),
  problem: TEXT,
  failure: TEXT,
  consequence: TEXT,
  knownBugs: listOf(TEXT),
  maybe: listOf(WHOLE_NUMBER),
  verdict: VERDICT,
};

/**
 * A set grows, and then its bugs have other numbers. A mark holds the words of the bugs it numbers, so
 * the numbers are found again. A verdict about a bug that is gone is refused: it cannot be guessed.
 */
function inTodaysNumbers(
  { verdict: written, ...mark }: Written,
  bugs: readonly KnownBug[],
): Mark | string {
  const today = (number: number): number | undefined => {
    const failure = mark.knownBugs[number - 1];
    const at = bugs.findIndex((bug) =>
      failure === undefined
        ? bug === bugs[number - 1]
        : showInvisible(bug.failure) === failure,
    );
    return at === -1 ? undefined : at + 1;
  };
  const maybe = mark.maybe.flatMap((number) => today(number) ?? []);
  const verdict = verdictOf(written);
  if (verdict?.kind !== "bug") return { ...mark, maybe, verdict };
  const number = today(verdict.number);
  return number === undefined
    ? `bug ${verdict.number} is not in the set any more`
    : { ...mark, maybe, verdict: { kind: "bug", number } };
}

async function textOf(file: string): Promise<string> {
  return readFile(file, "utf8").catch((error: unknown) => {
    // The first mark makes the file.
    if (isAbsent(error)) return "";
    throw error;
  });
}
