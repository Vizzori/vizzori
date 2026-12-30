import type { CommitSha } from "../commit.ts";
import { GitFailure } from "../process.ts";
import { askGit, emptyTree, outputOf, type Snapshot } from "../snapshot.ts";
import type { ListedFile } from "./change.ts";

/** Files nobody may show to a model, whoever asks for them. */
export interface ClosedFiles {
  /** From the root of the repository, for git. Capital and small letters are the same. */
  readonly patterns: readonly string[];
  /** All of them in the commit under review. One that was moved out of a closed place is still closed. */
  readonly files: ReadonlySet<string>;
  /** Those the change touches. */
  readonly changed: readonly ListedFile[];
}

const MAX_BYTES = 20_000_000;

/**
 * The files of a commit that a pattern closes. Git matches the patterns, like those of a reviewer, and
 * it lists a commit by comparing it with an empty one.
 */
export async function closedAt(
  snapshot: Snapshot,
  commit: CommitSha,
  patterns: readonly string[],
  signal: AbortSignal,
): Promise<ReadonlySet<string>> {
  if (patterns.length === 0) return new Set();
  const args = [
    "--no-literal-pathspecs",
    "diff-tree",
    "-r",
    "-z",
    "--name-only",
    emptyTree(commit),
    commit,
    "--",
    ...patterns.map((pattern) => `:(top,glob,icase)${pattern}`),
  ];
  const { out, cut } = outputOf(
    await askGit(snapshot, args, signal, MAX_BYTES),
  );
  if (cut) throw new GitFailure("git failed", "too many closed files");
  return new Set(out.toString("utf8").split("\0").slice(0, -1));
}

/** For a command that looks at everything else. */
export const without = (patterns: readonly string[]): readonly string[] =>
  patterns.map((pattern) => `:(top,exclude,glob,icase)${pattern}`);
