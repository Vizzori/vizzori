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

/** The files of a commit that a pattern closes. */
export async function closedAt(
  snapshot: Snapshot,
  commit: CommitSha,
  patterns: readonly Pattern[],
  signal: AbortSignal,
): Promise<ReadonlySet<string>> {
  if (patterns.length === 0) return new Set();
  const args = ["ls-tree", "-r", "-z", "--name-only", "--full-tree", commit];
  const { out, cut } = outputOf(
    await askGit(snapshot, args, signal, MAX_BYTES),
  );
  if (cut) throw new GitFailure("git failed", "too many files");
  const isClosed = closing(patterns);
  return new Set(
    out.toString("utf8").split("\0").slice(0, -1).filter(isClosed),
  );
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
