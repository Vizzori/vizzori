import { isCommitSha, type CommitSha } from "../commit.ts";
import { GitFailure } from "../process.ts";
import { askGit, outputOf, type Snapshot } from "../snapshot.ts";
import {
  closedIn,
  patternsOf,
  without,
  type ClosedFiles,
  type ClosedThere,
} from "./closed.ts";
import { copiesIn, type Source, type Target } from "./copied.ts";
import { parseDiff, parseList } from "./parse-diff.ts";

/** What a branch did since it left the main one. */
export interface Change {
  /** The commit both sides come from. */
  readonly base: CommitSha;
  readonly files: readonly ChangedFile[];
  /** Files that changed as well, and that the patterns leave out. */
  readonly leftOut: readonly string[];
  readonly closed: ClosedFiles;
  /** So many of them only because the change is too big to tell whether they hold what was closed. */
  readonly closedInDoubt: number;
}

export interface ListedFile {
  /** Where the file is after the change, or where it was if the change deletes it. */
  readonly path: string;
  readonly status: "added" | "changed" | "deleted" | "moved";
  /** Where a moved file was, or what was copied. */
  readonly before?: string;
}

export interface ChangedFile extends ListedFile {
  readonly binary: boolean;
  /** It is not UTF-8, so in place of some characters there is a mark, and nobody knows which they were. */
  readonly damaged?: true;
  /** Pieces of the file in which something changed. Within one, no line is missing. */
  readonly hunks: readonly (readonly DiffLine[])[];
  /**
   * The same pieces with more lines around them, where there are more. Nobody is shown those: they tell
   * what a line is about, such as a password whose name stands above it.
   */
  readonly around?: readonly (readonly DiffLine[])[];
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
  const paths = [...from.paths.map(pathspec), ...without(patterns)];
  const [[old, now], diff, wide, names, alike] = await Promise.all([
    closedIn(head, [base, head.commit], patterns, signal),
    // As many lines around a change as a code host shows: a finding may point at them.
    compare(head, base, { options: patchWith(3), paths }, signal),
    compare(
      head,
      base,
      { options: patchWith(AROUND), paths, most: MAX_WIDE_BYTES },
      signal,
    ),
    compare(head, base, NAMES_OF_ALL, signal),
    compare(head, base, NAMES_OF_ALIKE, signal),
  ]);
  if (
    diff === undefined ||
    wide === undefined ||
    names === undefined ||
    alike === undefined
  )
    return { ok: false, reason: "too large" };
  const all = parseList(names.toString("utf8"));
  const shut = new Set([...(old?.closed ?? []), ...(now?.closed ?? [])]);
  closeWhatIsAlike(shut, [...all, ...parseList(alike.toString("utf8"))]);
  const unsure = inDoubt(shut, all);
  const { found, doubted } = await copiesIn(
    head,
    base,
    openAndClosed({ base, old, head: head.commit, now }, all, {
      shut,
      unsure,
    }),
    signal,
  );
  for (const path of [...unsure, ...found, ...doubted]) shut.add(path);
  const changed = all.filter((file) =>
    namesOf(file).some((name) => shut.has(name)),
  );
  const closed = new Set(changed.flatMap(namesOf));
  const around = new Map(
    parseDiff(wide).map(({ path, hunks }) => [path, hunks]),
  );
  const files = parseDiff(diff)
    .filter((file) => !namesOf(file).some((name) => closed.has(name)))
    .map((file) => {
      const more = around.get(file.path) ?? [];
      return more.flat().length > file.hunks.flat().length
        ? { ...file, around: more }
        : file;
    });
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
      closed: {
        patterns,
        files: new Set([...(now?.closed ?? []), ...closed]),
        changed,
      },
      closedInDoubt: unsure.length + doubted.length,
    },
  };
}

/**
 * What is compared with what: all that is closed, before the change or because of it, with every file that
 * the change adds something to and that is open so far.
 */
function openAndClosed(
  {
    base,
    old,
    head,
    now,
  }: {
    readonly base: CommitSha;
    readonly old: ClosedThere | undefined;
    readonly head: CommitSha;
    readonly now: ClosedThere | undefined;
  },
  files: readonly ListedFile[],
  known: {
    readonly shut: ReadonlySet<string>;
    readonly unsure: readonly string[];
  },
): {
  readonly sources: readonly Source[];
  readonly targets: readonly Target[];
} {
  const there = files.filter(({ status }) => status !== "deleted");
  const isShut = (file: ListedFile): boolean =>
    namesOf(file).some((name) => known.shut.has(name));
  const sourcesIn = (
    commit: CommitSha,
    stored: ClosedThere | undefined,
    paths: Iterable<string>,
  ): readonly Source[] =>
    [...paths].flatMap((path) => {
      const file = stored?.files.get(path);
      return file === undefined ? [] : [{ ...file, commit }];
    });
  const unsure = new Set(known.unsure);
  return {
    sources: [
      ...sourcesIn(base, old, old?.closed ?? []),
      ...sourcesIn(
        head,
        now,
        there.filter(isShut).map(({ path }) => path),
      ),
    ],
    targets: there
      .filter((file) => !isShut(file) && !unsure.has(file.path))
      .map((file) => ({
        file,
        bytes: now?.files.get(file.path)?.bytes ?? 0,
      })),
  };
}

/** A file that was moved into a closed place, or out of one, held much the same before and after. */
function closeWhatIsAlike(
  shut: Set<string>,
  files: readonly ListedFile[],
): void {
  for (let known = -1; known < shut.size;) {
    known = shut.size;
    for (const { path, status, before } of files) {
      if (before === undefined) continue;
      if (shut.has(before)) shut.add(path);
      // What was copied into a closed place was open, and it still is where it was.
      if (shut.has(path) && status === "moved") shut.add(before);
    }
  }
}

/**
 * Git compares every new file with every one that is gone or changed. Above this number times itself it
 * finds only what is exactly the same, and does not say so. We name the number, so that we know it.
 */
const MOST_COMPARED = 1_000;

/**
 * The files that may hold what a closed one held, or held what a closed one holds, when git did not look:
 * all that are new, when something closed is gone or changed, and all that are gone, when something
 * closed is new.
 */
function inDoubt(
  shut: ReadonlySet<string>,
  files: readonly ListedFile[],
): readonly string[] {
  const came = files.filter(({ status }) => /^(added|moved)$/.test(status));
  const were = files.filter(({ status }) => status !== "added");
  if (came.length * were.length <= MOST_COMPARED ** 2) return [];
  const only = (status: ListedFile["status"]): readonly string[] =>
    files
      .filter((file) => file.status === status && !shut.has(file.path))
      .map(({ path }) => path);
  return [
    ...(were.some(({ path, before = path }) => shut.has(before))
      ? only("added")
      : []),
    ...(came.some(({ path }) => shut.has(path)) ? only("deleted") : []),
  ];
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

const AROUND = 25;
const MAX_WIDE_BYTES = 5 * MAX_DIFF_BYTES;

const patchWith = (around: number): readonly string[] => [
  "--patch",
  `--unified=${around}`,
  "--no-ext-diff",
  "--no-textconv",
];

interface Asked {
  readonly options: readonly string[];
  readonly paths: readonly string[];
  /** In bytes. */
  readonly most?: number;
}

const NAMES_OF_ALL: Asked = { options: [], paths: [] };

/** Only to tell what is closed: a third of a secret is one, too, and so is a copy. */
const NAMES_OF_ALIKE: Asked = {
  options: ["--find-renames=30%", "--find-copies=30%"],
  paths: [],
};

/** Nothing when git has more to say than anybody wants to read. */
async function compare(
  head: Snapshot,
  base: CommitSha,
  { options, paths, most = MAX_DIFF_BYTES }: Asked,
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
        `-l${MOST_COMPARED}`,
        ...options,
        base,
        head.commit,
        "--",
        ...paths,
      ],
      signal,
      most,
    ),
  );
  return cut ? undefined : out;
}

function pathspec(pattern: string): string {
  return pattern.startsWith("!")
    ? `:(top,exclude,glob)${pattern.slice(1)}`
    : `:(top,glob)${pattern}`;
}
