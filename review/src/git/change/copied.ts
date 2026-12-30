import type { CommitSha } from "../commit.ts";
import { askGit, emptyTree, outputOf, type Snapshot } from "../snapshot.ts";
import type { ListedFile } from "./change.ts";
import type { Stored } from "./closed.ts";
import { parseDiff } from "./parse-diff.ts";

/** A closed file, in a commit that has it. */
export interface Source extends Stored {
  readonly commit: CommitSha;
}

/** A file of the change that is open so far. */
export interface Target {
  readonly file: ListedFile;
  /** After the change. */
  readonly bytes: number;
}

export interface Copies {
  /** Paths of those that hold a good part of what a closed file holds. */
  readonly found: readonly string[];
  /** Paths of those of which nobody can tell, because there is too much to compare. */
  readonly doubted: readonly string[];
}

/** Two files are alike when so much of the bigger one stands in the other. Git counts what moved like this. */
const SHARE = 0.3;
/** Of the sizes alone. They count white space, and we do not. */
const SHARE_OF_SIZES = SHARE / 2;

const MOST_READ_BYTES = 200_000_000;
const MOST_READ_AT_ONCE = 20_000_000;
/** On Windows all arguments together have 32,767 letters, and each quote among them takes two. */
const MOST_LETTERS_OF_PATHS = 12_000;
/** How often a piece of a closed file may be found in a file of the change. It is a second of work. */
const MOST_FOUND = 20_000_000;

/**
 * Looks for what closed files hold in what the change adds. Git does this only for closed files that the
 * change touches: to look at all others it would compare every file of the repository.
 *
 * Only what is added counts, so an open file that always was much like a closed one stays open.
 */
export async function copiesIn(
  head: Snapshot,
  base: CommitSha,
  {
    sources,
    targets,
  }: {
    readonly sources: readonly Source[];
    readonly targets: readonly Target[];
  },
  signal: AbortSignal,
): Promise<Copies> {
  // The same content is read once, wherever it lies.
  const all = [...new Map(sources.map((one) => [one.object, one])).values()];
  const near = targets.filter((one) =>
    all.some((source) => mayBeAlike(source, one)),
  );
  const closed = all.filter((one) =>
    near.some((target) => mayBeAlike(one, target)),
  );
  const found = new Set<string>();
  const ended = (whole: boolean): Copies => ({
    found: [...found],
    doubted: whole
      ? []
      : near.map(({ file }) => file.path).filter((path) => !found.has(path)),
  });
  if (near.length === 0) return ended(true);
  if (closed.reduce((sum, { bytes }) => sum + bytes, 0) > MOST_READ_BYTES)
    return ended(false);

  const added = await readAdded(head, base, near, signal);
  if (added === undefined) return ended(false);
  const places = placesOf(added);
  let looks = 0;
  for (const some of parted(closed, ({ path }) => [path])) {
    const texts = await readWhole(head, some, signal);
    if (texts === undefined) return ended(false);
    for (const source of texts) {
      const shared = new Map<Pieces, number>();
      for (const [piece, times] of source.times)
        for (const place of places.get(piece) ?? []) {
          looks += 1;
          const both = Math.min(times, place.times) * piece.length;
          shared.set(place.of, (shared.get(place.of) ?? 0) + both);
        }
      if (looks > MOST_FOUND) return ended(false);
      for (const [target, letters] of shared)
        if (letters >= SHARE * Math.max(source.letters, target.letters))
          found.add(target.path);
    }
  }
  return ended(true);
}

/** Of a file that was there before, nobody knows yet how little of it is new. */
const mayBeAlike = (source: Source, { file, bytes }: Target): boolean =>
  bytes > 0 &&
  source.bytes > 0 &&
  bytes >= SHARE_OF_SIZES * source.bytes &&
  (file.status !== "added" || source.bytes >= SHARE_OF_SIZES * bytes);

/** What a file consists of, for comparing. */
interface Pieces {
  readonly path: string;
  /** How often each piece is there. */
  readonly times: ReadonlyMap<string, number>;
  readonly letters: number;
}

/** A longer line, such as a key without line breaks, is more than one piece. */
const PIECE = /.{1,64}/gsu;

/**
 * Its lines, without the space around them: who copies a text often moves it to the right. A line of
 * signs only, such as a bracket, stands in every file and says nothing.
 */
function piecesOf(path: string, lines: readonly string[]): Pieces {
  const times = new Map<string, number>();
  let letters = 0;
  for (const line of lines) {
    if (!/[\p{L}\p{N}]/u.test(line)) continue;
    for (const [piece] of line.trim().matchAll(PIECE)) {
      times.set(piece, (times.get(piece) ?? 0) + 1);
      letters += piece.length;
    }
  }
  return { path, times, letters };
}

interface Occurrence {
  readonly of: Pieces;
  readonly times: number;
}

function placesOf(
  files: readonly Pieces[],
): ReadonlyMap<string, readonly Occurrence[]> {
  const places = new Map<string, Occurrence[]>();
  for (const of of files)
    for (const [piece, times] of of.times) {
      const there = places.get(piece);
      if (there === undefined) places.set(piece, [{ of, times }]);
      else there.push({ of, times });
    }
  return places;
}

/** What the change adds to each of them. Nothing when it is too much, or when git did not find one. */
async function readAdded(
  head: Snapshot,
  base: CommitSha,
  targets: readonly Target[],
  signal: AbortSignal,
): Promise<readonly Pieces[] | undefined> {
  const pathsOf = ({ file: { path, before } }: Target): readonly string[] =>
    before === undefined ? [path] : [before, path];
  const files: Pieces[] = [];
  for (const some of parted(targets, pathsOf)) {
    const read = await readLines(
      head,
      {
        from: base,
        to: head.commit,
        paths: some.flatMap(pathsOf),
        most: MOST_READ_AT_ONCE,
      },
      signal,
    );
    if (read === undefined) return undefined;
    for (const { file } of some) {
      const own = read.get(file.path);
      if (own === undefined) return undefined;
      files.push(own);
    }
  }
  return files;
}

/** The same for all that closed files hold. */
async function readWhole(
  head: Snapshot,
  sources: readonly Source[],
  signal: AbortSignal,
): Promise<readonly Pieces[] | undefined> {
  const files: Pieces[] = [];
  for (const commit of new Set(sources.map((one) => one.commit))) {
    const own = sources.filter((one) => one.commit === commit);
    const bytes = own.reduce((sum, one) => sum + one.bytes, 0);
    const read = await readLines(
      head,
      {
        from: emptyTree(commit),
        to: commit,
        paths: own.map(({ path }) => path),
        // Each line gets a sign before it, and each file a few lines with its name.
        most: 2 * bytes + own.length * 1_000 + 20 * MOST_LETTERS_OF_PATHS,
      },
      signal,
    );
    if (read === undefined || own.some(({ path }) => !read.has(path)))
      return undefined;
    files.push(...read.values());
  }
  return files;
}

async function readLines(
  head: Snapshot,
  asked: {
    readonly from: string;
    readonly to: CommitSha;
    readonly paths: readonly string[];
    readonly most: number;
  },
  signal: AbortSignal,
): Promise<ReadonlyMap<string, Pieces> | undefined> {
  const { out, cut } = outputOf(
    await askGit(
      head,
      [
        ...["diff-tree", "-r", "-z", "--raw", "--patch", "--unified=0"],
        // One zero byte in a file, and git would only say that it differs.
        ...["--text", "--find-renames", "--no-ext-diff", "--no-textconv"],
        ...[asked.from, asked.to, "--", ...asked.paths],
      ],
      signal,
      asked.most,
    ),
  );
  if (cut) return undefined;
  return new Map(
    parseDiff(out).map(({ path, hunks }) => [
      path,
      piecesOf(
        path,
        hunks
          .flat()
          .filter(({ kind }) => kind === "added")
          .map(({ text }) => text),
      ),
    ]),
  );
}

/** In parts that one call of git can take. */
function parted<T extends Source | Target>(
  all: readonly T[],
  pathsOf: (one: T) => readonly string[],
): readonly (readonly T[])[] {
  const parts: T[][] = [];
  let letters = Infinity;
  let bytes = 0;
  for (const one of all) {
    const more = pathsOf(one).join("   ").length + 3;
    letters += more;
    bytes += one.bytes;
    if (letters > MOST_LETTERS_OF_PATHS || bytes > MOST_READ_AT_ONCE) {
      parts.push([]);
      letters = more;
      bytes = one.bytes;
    }
    parts.at(-1)?.push(one);
  }
  return parts;
}
