import { access, mkdir, open, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import type { RunRecord } from "./record.ts";

/** Where the record of one run goes. */
export interface RecordPlace {
  readonly file: string;
  /** What is written until it is whole. If it stays, the run was killed. */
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

/** Afterwards the whole record is in its place, or there is none. */
export async function storeRecord(
  { file, unfinished }: RecordPlace,
  record: RunRecord,
): Promise<{ readonly ok: true } | StoreProblem> {
  try {
    const handle = await open(unfinished, "r+");
    try {
      await handle.writeFile(`${JSON.stringify(record, null, 2)}\n`);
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
