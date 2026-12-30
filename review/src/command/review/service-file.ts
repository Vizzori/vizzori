import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, sep } from "node:path";
import type { GitProgram } from "../../git/process.ts";
import { homeOf } from "../../git/snapshot.ts";

/** The variable that names the settings of whoever runs vizzori. */
export const SERVICE_SETTINGS = "VIZZORI_SERVICE_SETTINGS";

/**
 * What is wrong with the place of these settings, if anything. They decide who gets the code and what is
 * closed. In the repository under review the author of a change would decide it.
 */
export async function misplaced(
  file: string,
  repositories: readonly string[],
  program: GitProgram,
  signal: AbortSignal,
): Promise<string | undefined> {
  // One seen from a folder is another file wherever the program is started.
  if (!isAbsolute(file))
    return `${SERVICE_SETTINGS} must be an absolute path, and ${file} is none.`;
  // Whoever reads it says that it is not there.
  const real = await realpath(file).catch(() => undefined);
  if (real === undefined) return undefined;
  const own = await homeOf({ folder: dirname(real), program }, signal);
  for (const folder of repositories) {
    const home = await homeOf({ folder, program }, signal);
    if (home === undefined) continue;
    const inside = home.folders.some((one) => isBelow(real, one));
    if (inside || own?.gitFolder === home.gitFolder)
      return `${SERVICE_SETTINGS} must not lie in a repository that is reviewed, and ${file} does. Who changes the code would decide who gets it.`;
  }
  return undefined;
}

function isBelow(file: string, folder: string): boolean {
  const way = relative(folder, file);
  return way !== ".." && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}
