import { existsSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { access, mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { RunMeter } from "../model/meter.ts";
import type { RunRecord } from "./record.ts";

/** Where the record of one run goes. */
export interface RecordPlace {
  readonly file: string;
  /** What is written until it is whole. If it stays, the run was killed, and it says what it cost. */
  readonly unfinished: string;
}

/**
 * Whatever is written goes here first and gets its name when it is whole. A disk that is full, or a
 * kill in the middle, then costs only what was new.
 */
const besides = ({ unfinished }: RecordPlace): string => `${unfinished}.new`;

export interface StoreProblem {
  readonly ok: false;
  readonly problem: string;
}

/**
 * Takes the place before the run. A review without a record does not count, so one that would find
 * no place for it must not cost anything first.
 */
export async function takePlace(
  file: string,
): Promise<{ readonly ok: true; readonly place: RecordPlace } | StoreProblem> {
  if (await isThere(file))
    return { ok: false, problem: `${file}: it is there already` };
  const place = { file, unfinished: `${file}.unfinished` };
  try {
    // A record quotes the code under review. It is for the person who ran the review.
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    await (await open(place.unfinished, "wx", 0o600)).close();
    return { ok: true, place };
  } catch (error) {
    return problemOf(error);
  }
}

/**
 * A meter that also writes down at once what each request cost. Nobody can say it afterwards when the
 * process is killed.
 */
export function noteSpending(
  meter: RunMeter,
  place: RecordPlace,
  about: Pick<RunRecord, "startedAt" | "repository" | "base" | "head">,
): RunMeter {
  const { unfinished } = place;
  const note = (): void => {
    const { microDollars } = meter.spent();
    const spending = {
      ...about,
      microDollars,
      // One more request may be under way.
      costKnown: false,
      attempts: meter.attempts(),
    };
    try {
      // When somebody removed the place, the end of the run says so.
      if (!existsSync(unfinished)) return;
      writeFileSync(besides(place), `${JSON.stringify(spending, null, 2)}\n`, {
        mode: 0o600,
        flush: true,
      });
      renameSync(besides(place), unfinished);
    } catch {
      // The place is full. The note before this one is still there, and the run learns of the problem
      // when it stores its record.
      rmSync(besides(place), { force: true });
    }
  };
  note();
  return {
    ...meter,
    record(attempt) {
      meter.record(attempt);
      note();
    },
  };
}

/** Afterwards the whole record is in its place, or there is none and the note of the costs is left. */
export async function storeRecord(
  place: RecordPlace,
  record: RunRecord,
): Promise<{ readonly ok: true } | StoreProblem> {
  const { file, unfinished } = place;
  const written = besides(place);
  try {
    // When somebody removed the place in the meantime, this says so.
    await access(unfinished);
    await writeFile(written, `${JSON.stringify(record, null, 2)}\n`, {
      mode: 0o600,
      flush: true,
    });
    await rename(written, file);
  } catch (error) {
    await rm(written, { force: true }).catch(() => {
      // The first problem is the one to tell.
    });
    const { problem } = problemOf(error);
    return {
      ok: false,
      problem: (await isThere(unfinished))
        ? `${problem}. What it cost is in ${unfinished}`
        : problem,
    };
  }
  await rm(unfinished, { force: true }).catch(() => {
    // The record is whole, and says the same and more.
  });
  return { ok: true };
}

function isThere(file: string): Promise<boolean> {
  return access(file).then(
    () => true,
    () => false,
  );
}

function problemOf(error: unknown): StoreProblem {
  return {
    ok: false,
    problem: error instanceof Error ? error.message : String(error),
  };
}
