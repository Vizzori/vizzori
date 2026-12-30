import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";

/**
 * When each name of a commit was fetched last. Git does not say it: a branch that did not move is not
 * written again. Each has a file of the same name here, and the time of the file counts.
 */
const FOLDER = "fetched";

export async function markFetched(
  folder: string,
  names: readonly string[],
): Promise<void> {
  const now = new Date().toISOString();
  for (const name of names) {
    const file = join(folder, FOLDER, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `${now}\n`);
  }
}

/** In milliseconds since 1970. Empty when nothing was ever fetched whole. */
export async function readMarks(
  folder: string,
): Promise<ReadonlyMap<string, number>> {
  const root = join(folder, FOLDER);
  const marks = new Map<string, number>();
  for (const file of await filesBelow(root)) {
    const { mtimeMs } = await stat(file);
    marks.set(relative(root, file).split(sep).join("/"), mtimeMs);
  }
  return marks;
}

export const markOf = (folder: string, name: string): string =>
  join(folder, FOLDER, name);

/** Nothing for a folder that is not there. */
export async function filesBelow(folder: string): Promise<readonly string[]> {
  try {
    const all = await readdir(folder, { recursive: true, withFileTypes: true });
    return all
      .filter((one) => one.isFile())
      .map(({ parentPath, name }) => join(parentPath, name));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return [];
    throw error;
  }
}
