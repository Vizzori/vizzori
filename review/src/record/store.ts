import { writeFileSync } from "node:fs";
import { access, mkdir, open, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import type { RunMeter } from "../model/meter.ts";
import type { RunRecord } from "./record.ts";

/** Where the record of one run goes. */
export interface RecordPlace {
  readonly file: string;
  /** What is written until it is whole. If it stays, the run was killed, and it says what it cost. */
  readonly unfinished: string;
}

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
  { unfinished }: RecordPlace,
  about: Pick<RunRecord, "startedAt" | "repository" | "base" | "head">,
): RunMeter {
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
      // Not a new file: when somebody removed the place, the end of the run says so. The text only
      // gets longer, so nothing is left behind it.
      writeFileSync(unfinished, `${JSON.stringify(spending, null, 2)}\n`, {
        flag: "r+",
      });
    } catch {
      // The place is gone or full. The run learns that when it stores its record.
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

/** Afterwards the whole record is in its place, or there is none. */
export async function storeRecord(
  { file, unfinished }: RecordPlace,
  record: RunRecord,
): Promise<{ readonly ok: true } | StoreProblem> {
  try {
    const handle = await open(unfinished, "r+");
    try {
      const text = `${JSON.stringify(record, null, 2)}\n`;
      await handle.writeFile(text);
      // What was noted on the way is under it.
      await handle.truncate(Buffer.byteLength(text));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(unfinished, file);
    return { ok: true };
  } catch (error) {
    await rm(unfinished, { force: true }).catch(() => {
      // The first problem is the one to tell. An unfinished file says by its name what it is.
    });
    return problemOf(error);
  }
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
