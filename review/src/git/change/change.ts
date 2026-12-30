import { isCommitSha, type CommitSha } from "../commit.ts";
import { GitFailure } from "../process.ts";
import { askGit, outputOf, type Snapshot } from "../snapshot.ts";
import { closedAt, patternsOf, without, type ClosedFiles } from "./closed.ts";
import { parseDiff, parseList } from "./parse-diff.ts";

/** What a branch did since it left the main one. */
export interface Change {
  /** The commit both sides come from. */
  readonly base: CommitSha;
  readonly files: readonly ChangedFile[];
  /** Files that changed as well, and that the patterns leave out. */
  readonly leftOut: readonly string[];
  readonly closed: ClosedFiles;
}

export interface ListedFile {
  /** Where the file is after the change, or where it was if the change deletes it. */
  readonly path: string;
  readonly status: "added" | "changed" | "deleted" | "moved";
  /** Where a moved file was. */
  readonly before?: string;
}

export interface ChangedFile extends ListedFile {
  readonly binary: boolean;
  /** It is not UTF-8, so in place of some characters there is a mark, and nobody knows which they were. */
  readonly damaged?: true;
  /** Pieces of the file in which something changed. Within one, no line is missing. */
  readonly hunks: readonly (readonly DiffLine[])[];
}

/** A line and its number on each side where it exists. */
export type DiffLine =
  | {
      readonly kind: "context";
      readonly old: number;
      readonly new: number;
      readonly text: string;
    }
  | { readonly kind: "removed"; readonly old: number; readonly text: string }
  | { readonly kind: "added"; readonly new: number; readonly text: string };

export type ReadChange =
  { readonly ok: true; readonly change: Change } | NotRead;

export type ListChanged =
  { readonly ok: true; readonly files: readonly ListedFile[] } | NotRead;

interface NotRead {
  readonly ok: false;
  readonly reason: "no common commit" | "too large";
}

const MAX_DIFF_BYTES = 20_000_000;

/**
 * Reads what happened between the base and the commit of the snapshot. Git compares with the last
 * commit both have, so what others did on the main branch meanwhile is not taken for a part of it.
 *
 * `paths` are patterns such as `src/**`. One that begins with `!` leaves files out. `closed` are those
 * of files nobody may show, and no line of such a file is in the result.
 */
export async function readChange(
  head: Snapshot,
  from: {
    readonly base: CommitSha;
    readonly paths: readonly string[];
    readonly closed: readonly string[];
  },
  signal: AbortSignal,
): Promise<ReadChange> {
  const base = await commonCommit(head, from.base, signal);
  if (base === undefined) return { ok: false, reason: "no common commit" };
  const patterns = patternsOf(from.closed);
  const [before, after, diff, names] = await Promise.all([
    closedAt(head, base, patterns, signal),
    closedAt(head, head.commit, patterns, signal),
    compare(
      head,
      base,
      {
        options: [
          "--patch",
          // As many lines around a change as a code host shows: a finding may point at them.
          "--unified=3",
          "--no-ext-diff",
          "--no-textconv",
        ],
        paths: [...from.paths.map(pathspec), ...without(patterns)],
      },
      signal,
    ),
    compare(head, base, NAMES_OF_ALL, signal),
  ]);
  if (diff === undefined || names === undefined)
    return { ok: false, reason: "too large" };
  const all = parseList(names.toString("utf8"));
  // A file that was moved into a closed place, or out of one, held the same before and after.
  const changed = all.filter((file) =>
    namesOf(file).some((name) => before.has(name) || after.has(name)),
  );
  const closed = new Set(changed.flatMap(namesOf));
  const files = parseDiff(diff).filter(
    (file) => !namesOf(file).some((name) => closed.has(name)),
  );
  const known = new Set([...files.map(({ path }) => path), ...closed]);
  const leftOut = all
    .map(({ path }) => path)
    .filter((path) => !known.has(path));
  return {
    ok: true,
    change: {
      base,
      files,
      leftOut,
      closed: { patterns, files: new Set([...after, ...closed]), changed },
    },
  };
}

const namesOf = ({ path, before }: ListedFile): readonly string[] =>
  before === undefined ? [path] : [path, before];

/** The same without the lines, and for all the files there are. */
export async function listChanged(
  head: Snapshot,
  main: CommitSha,
  signal: AbortSignal,
): Promise<ListChanged> {
  const base = await commonCommit(head, main, signal);
  if (base === undefined) return { ok: false, reason: "no common commit" };
  const names = await compare(head, base, NAMES_OF_ALL, signal);
  return names === undefined
    ? { ok: false, reason: "too large" }
    : { ok: true, files: parseList(names.toString("utf8")) };
}

async function commonCommit(
  head: Snapshot,
  main: CommitSha,
  signal: AbortSignal,
): Promise<CommitSha | undefined> {
  const common = await askGit(head, ["merge-base", main, head.commit], signal);
  if (common.kind === "ended" && common.exit === 1) return undefined;
  const base = outputOf(common).out.toString("utf8").trim();
  if (!isCommitSha(base))
    throw new GitFailure("git failed", "a commit that cannot be read");
  return base;
}

interface Asked {
  readonly options: readonly string[];
  readonly paths: readonly string[];
}

const NAMES_OF_ALL: Asked = { options: [], paths: [] };

/** Nothing when git has more to say than anybody wants to read. */
async function compare(
  head: Snapshot,
  base: CommitSha,
  { options, paths }: Asked,
  signal: AbortSignal,
): Promise<Buffer | undefined> {
  const { out, cut } = outputOf(
    await askGit(
      head,
      [
        // Everywhere else a path is only a path. Here it is a pattern, and git knows how to match it.
        "--no-literal-pathspecs",
        "diff-tree",
        "-r",
        "-z",
        "--raw",
        "--find-renames",
        ...options,
        base,
        head.commit,
        "--",
        ...paths,
      ],
      signal,
      MAX_DIFF_BYTES,
    ),
  );
  return cut ? undefined : out;
}

function pathspec(pattern: string): string {
  return pattern.startsWith("!")
    ? `:(top,exclude,glob)${pattern.slice(1)}`
    : `:(top,glob)${pattern}`;
}
