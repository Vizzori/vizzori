import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { cleanFetched } from "../../git/kept/clean.ts";
import { deleteRecords } from "../../record/old.ts";
import { gitOf, messageOf, type Answer, type Surroundings } from "../answer.ts";
import { count } from "../report.ts";
import { stateFolder } from "../review/conduct.ts";

const DAY_MS = 24 * 60 * 60_000;

/**
 * `vizzori review clean`: deletes the records and the fetched code that are older than so many days.
 * What one folder has against it does not keep the others.
 */
export async function cleanUp(
  days: number,
  surroundings: Surroundings,
): Promise<Answer> {
  const { cancel } = surroundings;
  const state = stateFolder(surroundings);
  const before = new Date(Date.now() - days * DAY_MS);
  const problems: string[] = [];
  const tryTo = async <T>(
    folder: string,
    work: () => Promise<T>,
  ): Promise<T | undefined> => {
    try {
      return await work();
    } catch (error) {
      problems.push(
        `${folder}: ${cancel.aborted ? "it was stopped" : messageOf(error)}`,
      );
      return undefined;
    }
  };

  const runs = join(state, "runs");
  const records = await tryTo(runs, () => deleteRecords(runs, before));
  let projects = 0;
  let inUse = 0;
  const code = join(state, "code");
  for (const name of (await tryTo(code, () => foldersIn(code))) ?? []) {
    if (cancel.aborted) break;
    const folder = join(code, name);
    const where = { folder, program: gitOf(surroundings) };
    const cleaned = await tryTo(folder, () =>
      cleanFetched(where, before, cancel),
    );
    if (cleaned === "deleted") projects += 1;
    if (cleaned === "in use") inUse += 1;
  }
  const left =
    inUse === 0
      ? ""
      : `Left alone the code of ${count(inUse, "project")}, because a review may be reading it\n`;
  const out = `Deleted ${count(records ?? 0, "record")} and the code of ${count(projects, "project")}, older than ${count(days, "day")}, in ${state}\n${left}`;
  return problems.length === 0
    ? { code: 0, out }
    : { code: 1, out, err: `Not all is clean: ${problems.join("\n")}\n` };
}

async function foldersIn(folder: string): Promise<readonly string[]> {
  try {
    const all = await readdir(folder, { withFileTypes: true });
    return all.filter((one) => one.isDirectory()).map(({ name }) => name);
  } catch (error) {
    // Nothing was ever fetched.
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return [];
    throw error;
  }
}
