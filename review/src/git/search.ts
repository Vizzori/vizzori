import { without, type ClosedFiles } from "./change/closed.ts";
import type { CommitSha } from "./commit.ts";
import type { RepoPath } from "./path.ts";
import { askGit, emptyTree, outputOf, type Snapshot } from "./snapshot.ts";

const MAX_MATCH_BYTES = 1_000_000;

export interface Match {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

export interface Query {
  readonly pattern: string;
  readonly regex: boolean;
  /** A file or a folder to stay in. Without it the whole commit is searched. */
  readonly under?: RepoPath | undefined;
  readonly closed: Pick<ClosedFiles, "patterns" | "files">;
}

export type Found =
  | {
      readonly kind: "matches";
      readonly matches: readonly Match[];
      readonly cut: boolean;
    }
  | { readonly kind: "bad pattern" }
  | { readonly kind: "too slow" };

export async function searchText(
  snapshot: Snapshot,
  query: Query,
  signal: AbortSignal,
): Promise<Found> {
  const how = [
    query.regex ? "--extended-regexp" : "--fixed-strings",
    "-e",
    query.pattern,
  ];
  const flags = [
    "-n",
    "-z",
    "-I",
    "--no-color",
    "--no-textconv",
    "--no-recurse-submodules",
  ];
  const { under, closed } = query;
  const where = [
    // As a place and never as a pattern, whatever is in its name.
    ...(under === undefined ? [] : [`:(top,literal)${under}`]),
    ...without(closed.patterns),
  ];
  const args = [
    ...["--no-literal-pathspecs", "grep", ...flags, ...how],
    ...[snapshot.commit, "--", ...where],
  ];
  const answer = await askGit(snapshot, args, signal, MAX_MATCH_BYTES);
  if (answer.kind === "too slow") return answer;
  if (answer.kind === "ended" && answer.exit === 1) {
    return { kind: "matches", matches: [], cut: false };
  }
  if (answer.kind === "ended" && answer.exit !== 0 && query.regex) {
    // Git answers a bad pattern and a broken repository with the same code. Only the pattern can
    // be wrong in an empty tree.
    const alone = await askGit(
      snapshot,
      ["grep", ...how, emptyTree(snapshot.commit)],
      signal,
    );
    if (alone.kind === "ended" && alone.exit > 1)
      return { kind: "bad pattern" };
  }
  const { out, cut } = outputOf(answer);
  const matches = parseMatches(out, snapshot.commit)
    // No pattern names a file that was moved out of a closed place.
    .filter(({ path }) => !closed.files.has(path));
  return { kind: "matches", matches, cut };
}

/** `<commit>:<path>\0<line>\0<text>\n`. A path may hold a line break, the text may not. */
function parseMatches(out: Buffer, commit: CommitSha): Match[] {
  const record = /([^\0]*)\0(\d+)\0([^\n]*)\n/gy;
  return [...out.toString("utf8").matchAll(record)].map(
    ([, path = "", line, text = ""]) => ({
      path: path.slice(commit.length + 1),
      line: Number(line),
      text,
    }),
  );
}
