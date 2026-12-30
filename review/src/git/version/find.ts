import { existsSync, realpathSync, statSync } from "node:fs";
import {
  delimiter,
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
} from "node:path";

const WINDOWS = process.platform === "win32";

export interface FoundGit {
  /** The whole path of git. Undefined when there is none we may start. */
  readonly file: string | undefined;
  /** Where git itself looks for programs. */
  readonly searchPath: string;
}

/**
 * Finds git once, so that nothing looks for it by its name later: for a bare name Windows takes a
 * `git.exe` of the current folder first, and that folder holds the files of a stranger.
 *
 * For the same reason a place on the PATH does not count when it depends on the current folder, or
 * lies in the repository there, such as `node_modules/.bin`. Git gets the PATH without them, too.
 */
export function findGit(searchPath: string, currentFolder: string): FoundGit {
  const current = realPathOf(currentFolder) ?? resolve(currentFolder);
  const repository = repositoryAround(current);
  const isSafe = (path: string): boolean => {
    const real = realPathOf(path);
    if (real === undefined || real === current) return false;
    return repository === undefined || !liesIn(repository, real);
  };
  const places = searchPath
    .split(delimiter)
    // Windows takes quotes around a place.
    .map((place) => (WINDOWS ? place.replaceAll('"', "") : place))
    .filter((place) => isWhole(place) && isSafe(place));
  return {
    file: places
      .map((place) => join(place, WINDOWS ? "git.exe" : "git"))
      .find((file) => isProgram(file) && isSafe(file)),
    searchPath: places.join(delimiter),
  };
}

/** On Windows `\tools` is a place on the current drive, whichever that is. */
const isWhole = (place: string): boolean =>
  isAbsolute(place) && (!WINDOWS || parse(place).root.length > 1);

/** The nearest one: a home folder that is a repository, too, may hold programs of the person. */
function repositoryAround(folder: string): string | undefined {
  if (existsSync(join(folder, ".git"))) return folder;
  const above = dirname(folder);
  return above === folder ? undefined : repositoryAround(above);
}

function liesIn(folder: string, path: string): boolean {
  const way = relative(folder, path);
  return !isAbsolute(way) && !/^\.\.(?:[\\/]|$)/.test(way);
}

function isProgram(file: string): boolean {
  const found = statSync(file, { throwIfNoEntry: false });
  // Windows tells nobody who may run a file.
  return found?.isFile() === true && (WINDOWS || (found.mode & 0o111) !== 0);
}

function realPathOf(path: string): string | undefined {
  try {
    return realpathSync.native(path);
  } catch {
    // The PATH names a folder that is not there, or that we may not see.
    return undefined;
  }
}
