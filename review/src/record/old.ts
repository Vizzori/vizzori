import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

/**
 * Deletes the records in a folder that were written before a moment, also those of reviews that were
 * killed. Other files stay. Answers how many went.
 */
export async function deleteRecords(
  folder: string,
  before: Date,
): Promise<number> {
  let deleted = 0;
  for (const one of await entriesOf(folder)) {
    if (!one.isFile() || !/\.json(\.unfinished(\.new)?)?$/.test(one.name))
      continue;
    const file = join(folder, one.name);
    if ((await stat(file)).mtimeMs >= before.getTime()) continue;
    await rm(file, { force: true });
    deleted += 1;
  }
  return deleted;
}

async function entriesOf(folder: string) {
  try {
    return await readdir(folder, { withFileTypes: true });
  } catch (error) {
    // Before the first review there is no folder.
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return [];
    throw error;
  }
}
