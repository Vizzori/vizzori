import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  fits,
  listOf,
  objectOf,
  oneOf,
  parseJson,
  TEXT,
  WHOLE_NUMBER,
  type Check,
  type Shape,
} from "../../shape/shape.ts";
import { isAbsent, shortName } from "../files.ts";
import type { KnownBug } from "../set.ts";
import { JUDGE_HASH, SAMENESS, type Said } from "./judge.ts";

/**
 * What came out for one finding. The model would not say the same a second time, so it is asked once,
 * and every later count is made from this.
 */
export interface StoredAnswer {
  readonly format: 1;
  readonly pullRequest: string;
  readonly finding: string;
  /** The notes of the list, by their names here: `bug 1`, or the name of a marked finding. */
  readonly list: readonly string[];
  readonly said: readonly Said[];
  /** The known bug it is, or the marked finding it repeats, or neither. */
  readonly bug: number | null;
  readonly repeats: string | null;
  readonly maybe: readonly number[];
}

/** With another known bug in the set, or another judge, the question is another one. */
export function answerFileFor(
  folder: string,
  finding: string,
  bugs: readonly KnownBug[],
): string {
  const about = bugs.map(({ path, side, from, to, failure }) => [
    path,
    side,
    from,
    to,
    failure,
  ]);
  const question = shortName([JUDGE_HASH, about]);
  return join(folder, "compared", `${finding}-${question}.json`);
}

/** Throws for an answer that cannot be read: to pass over it would mean to pay for it again. */
export async function readStoredAnswer(
  file: string,
): Promise<StoredAnswer | undefined> {
  const text = await readFile(file, "utf8").catch((error: unknown) => {
    if (isAbsent(error)) return undefined;
    throw error;
  });
  if (text === undefined) return undefined;
  const answer = parseJson(text);
  if (!fits(answer, STORED))
    throw new Error(`${file} cannot be read. Move it away, or repair it.`);
  return answer;
}

export async function storeAnswer(
  file: string,
  answer: StoredAnswer,
): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  // Half an answer would stop every later replay, so it gets its name when it is whole.
  await writeFile(
    `${file}.unfinished`,
    `${JSON.stringify(answer, null, 2)}\n`,
    { mode: 0o600 },
  );
  await rename(`${file}.unfinished`, file);
}

function orNull<T>(check: Check<T>): Check<T | null> {
  return {
    called: `${check.called}, or null`,
    holds: (value): value is T | null => value === null || check.holds(value),
  };
}

const STORED: Shape<StoredAnswer> = {
  format: { called: "1", holds: (value): value is 1 => value === 1 },
  pullRequest: TEXT,
  finding: TEXT,
  list: listOf(TEXT),
  said: listOf(
    objectOf<Said>({ number: WHOLE_NUMBER, why: TEXT, same: oneOf(SAMENESS) }),
  ),
  bug: orNull(WHOLE_NUMBER),
  repeats: orNull(TEXT),
  maybe: listOf(WHOLE_NUMBER),
};
