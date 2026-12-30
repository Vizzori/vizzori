import type { CommitSha } from "../commit.ts";
import { GitFailure } from "../process.ts";
import { askGit, outputOf, type Snapshot } from "../snapshot.ts";
import type { ListedFile } from "./change.ts";
import { closing, patternOf, type Pattern } from "./patterns.ts";

/** Files nobody may show to a model, whoever asks for them. */
export interface ClosedFiles {
  readonly patterns: readonly Pattern[];
  /** All of them in the commit under review. One that was moved out of a closed place is still closed. */
  readonly files: ReadonlySet<string>;
  /** Those the change touches. */
  readonly changed: readonly ListedFile[];
}

/** Whoever read the settings refused what is no pattern. Should one still come, it does not close nothing in silence. */
export function patternsOf(texts: readonly string[]): readonly Pattern[] {
  return texts.map((text) => {
    const pattern = patternOf(text);
    if (pattern === undefined)
      throw new Error("nobody understands a pattern of closed files");
    return pattern;
  });
}

const MAX_BYTES = 200_000_000;

/** What one commit has. */
export interface ClosedThere {
  /** Paths of those that are closed. */
  readonly closed: ReadonlySet<string>;
  readonly files: ReadonlyMap<string, Stored>;
}

/**
 * The files of each commit, and which of them are closed: those that a pattern closes, and all that hold the same as one of them in any of
 * these commits: a copy tells as much as the file itself.
 */
export async function closedIn(
  snapshot: Snapshot,
  commits: readonly CommitSha[],
  patterns: readonly Pattern[],
  signal: AbortSignal,
): Promise<readonly ClosedThere[]> {
  if (patterns.length === 0)
    return commits.map(() => ({ closed: new Set(), files: new Map() }));
  const lists = await Promise.all(
    commits.map((commit) => listAll(snapshot, commit, signal)),
  );
  const isClosed = closing(patterns);
  const contents = new Set(
    lists
      .flat()
      .filter(({ path }) => isClosed(path))
      .map(({ object }) => object)
      .filter((object) => !NOTHING_IN_IT.has(object)),
  );
  return lists.map((files) => ({
    closed: new Set(
      files
        .filter(({ path, object }) => contents.has(object) || isClosed(path))
        .map(({ path }) => path),
    ),
    files: new Map(files.map((file) => [file.path, file])),
  }));
}

/** What git calls an empty file, in each of the two ways to name objects. */
const NOTHING_IN_IT: ReadonlySet<string> = new Set([
  "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391",
  "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813",
]);

export interface Stored {
  readonly path: string;
  readonly object: string;
  /** Zero for a repository in the repository. */
  readonly bytes: number;
}

async function listAll(
  snapshot: Snapshot,
  commit: CommitSha,
  signal: AbortSignal,
): Promise<readonly Stored[]> {
  const args = ["ls-tree", "-r", "-l", "-z", "--full-tree", commit];
  const { out, cut } = outputOf(
    await askGit(snapshot, args, signal, MAX_BYTES),
  );
  if (cut) throw new GitFailure("git failed", "too many files");
  // `<mode> <type> <object> <bytes>\t<path>`, each ended by a zero byte.
  return out
    .toString("utf8")
    .split("\0")
    .slice(0, -1)
    .map((record) => {
      const tab = record.indexOf("\t");
      const [, , object = "", size] = record.slice(0, tab).split(/ +/);
      return {
        path: record.slice(tab + 1),
        object,
        bytes: size === "-" ? 0 : Number(size),
      };
    });
}

/**
 * For a command that looks at everything else. It only saves work: git does not understand every
 * pattern, so whoever asks it takes the closed files out of the answer as well.
 */
export const without = (patterns: readonly Pattern[]): readonly string[] =>
  patterns
    .flatMap(({ forGit }) =>
      forGit === undefined ? [] : [forGit, `${forGit}/**`],
    )
    .map((pattern) => `:(top,exclude,glob,icase)${pattern}`);
