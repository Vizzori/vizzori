import { realpath } from "node:fs/promises";
import { isCommitSha, type CommitSha } from "./commit.ts";
import type { RepoPath } from "./path.ts";
import {
  GitFailure,
  runGit,
  type GitAnswer,
  type GitProgram,
} from "./process.ts";

const MAX_LIST_BYTES = 4_000_000;

export interface Repository {
  readonly program: GitProgram;
  readonly gitFolder: string;
}

/** One commit of one repository. Whoever holds it can read that commit and nothing else. */
export interface Snapshot extends Repository {
  readonly commit: CommitSha;
}

export type Opened =
  | { readonly ok: true; readonly snapshot: Snapshot }
  | {
      readonly ok: false;
      readonly reason: "no repository" | "no such commit";
      /** What git said about it. */
      readonly detail: string;
    };

export type Entry =
  | {
      readonly kind: "file" | "link";
      readonly path: string;
      readonly object: string;
      readonly bytes: number;
    }
  | { readonly kind: "folder" | "submodule"; readonly path: string };

export interface Listed {
  readonly entries: readonly Entry[];
  /** There is more than was read. */
  readonly cut: boolean;
}

export async function openSnapshot(
  where: { readonly folder: string; readonly program: GitProgram },
  commit: CommitSha,
  signal: AbortSignal,
): Promise<Opened> {
  const repository = await findRepository(where, signal);
  if (repository === undefined)
    return { ok: false, reason: "no repository", detail: where.folder };
  const snapshot = { ...repository, commit };
  const there = endedOf(
    await askGit(snapshot, ["cat-file", "-e", `${commit}^{commit}`], signal),
  );
  // Git says 1 or 128 about a commit that is not there. Anything else is another failure.
  if (there.exit === 1 || there.exit === 128)
    return { ok: false, reason: "no such commit", detail: there.err };
  if (there.exit !== 0)
    throw new GitFailure("git failed", `exit ${there.exit}, ${there.err}`);
  return { ok: true, snapshot };
}

/** The repository a folder belongs to, if there is one. */
export async function findRepository(
  where: { readonly folder: string; readonly program: GitProgram },
  signal: AbortSignal,
): Promise<Repository | undefined> {
  const args = ["rev-parse", "--absolute-git-dir"];
  const { exit, out } = endedOf(
    await runGit({ ...where, args, maxBytes: 10_000 }, signal),
  );
  if (exit !== 0) return undefined;
  const gitFolder = out.toString("utf8").replace(/\n$/, "");
  return { program: where.program, gitFolder };
}

/** Where a repository lies on the disk, without any link on the way. */
export interface Home {
  /** One for all its working copies. */
  readonly gitFolder: string;
  /** This one, and the working copy, when there is one. */
  readonly folders: readonly string[];
}

/** The home of the repository a folder belongs to, if there is one. */
export async function homeOf(
  where: { readonly folder: string; readonly program: GitProgram },
  signal: AbortSignal,
): Promise<Home | undefined> {
  const ask = async (what: string): Promise<string | undefined> => {
    const args = ["rev-parse", "--path-format=absolute", what];
    const { exit, out } = endedOf(
      await runGit({ ...where, args, maxBytes: 10_000 }, signal),
    );
    const path = out.toString("utf8").replace(/\n$/, "");
    return exit === 0 && path !== "" ? realpath(path) : undefined;
  };
  const gitFolder = await ask("--git-common-dir");
  if (gitFolder === undefined) return undefined;
  const copy = await ask("--show-toplevel");
  return {
    gitFolder,
    folders: copy === undefined ? [gitFolder] : [gitFolder, copy],
  };
}

/** What a branch, a tag or a short name means right now. */
export async function findCommit(
  repository: Repository,
  name: string,
  signal: AbortSignal,
): Promise<CommitSha | undefined> {
  // Whatever comes after --end-of-options is a name, also when it begins with a dash.
  const args = ["rev-parse", "--verify", "--end-of-options"];
  const { exit, out } = endedOf(
    await runGit(
      {
        program: repository.program,
        folder: repository.gitFolder,
        args: [
          `--git-dir=${repository.gitFolder}`,
          ...args,
          `${name}^{commit}`,
        ],
        maxBytes: 10_000,
      },
      signal,
    ),
  );
  const commit = out.toString("utf8").trim();
  return exit === 0 && isCommitSha(commit) ? commit : undefined;
}

/** Whether everything in the older commit is in the history of the newer one, or they are the same. */
export async function isPartOf(
  older: Snapshot,
  newer: CommitSha,
  signal: AbortSignal,
): Promise<boolean> {
  const args = ["merge-base", "--is-ancestor", older.commit, newer];
  const { exit, err } = endedOf(await askGit(older, args, signal));
  if (exit === 0 || exit === 1) return exit === 0;
  throw new GitFailure("git failed", `exit ${exit}, ${err}`);
}

export async function findEntry(
  snapshot: Snapshot,
  path: RepoPath,
  signal: AbortSignal,
): Promise<Entry | undefined> {
  const { entries } = await listTree(snapshot, { path }, signal);
  return entries.find((entry) => entry.path === path);
}

/** What lies in a folder, or in the root. With `recursive`, every file below it and no folders. */
export function listFolder(
  snapshot: Snapshot,
  folder: { readonly path: RepoPath | undefined; readonly recursive: boolean },
  signal: AbortSignal,
): Promise<Listed> {
  const path = folder.path === undefined ? undefined : `${folder.path}/`;
  return listTree(snapshot, { path, recursive: folder.recursive }, signal);
}

export async function readObject(
  snapshot: Snapshot,
  entry: { readonly object: string; readonly bytes: number },
  signal: AbortSignal,
): Promise<Buffer> {
  const answer = await askGit(
    snapshot,
    ["cat-file", "blob", entry.object],
    signal,
    entry.bytes,
  );
  return outputOf(answer).out;
}

/** Git lists a path itself, or what is in it when the path ends with a slash. */
async function listTree(
  snapshot: Snapshot,
  what: { readonly path?: string | undefined; readonly recursive?: boolean },
  signal: AbortSignal,
): Promise<Listed> {
  const deep = what.recursive ? ["-r"] : [];
  const only = what.path === undefined ? [] : ["--", what.path];
  const args = [
    "ls-tree",
    "-z",
    "-l",
    "--full-tree",
    ...deep,
    snapshot.commit,
    ...only,
  ];
  const { out, cut } = outputOf(
    await askGit(snapshot, args, signal, MAX_LIST_BYTES),
  );
  // Every record ends with a zero byte. What follows the last one is empty, or cut off.
  const records = out.toString("utf8").split("\0").slice(0, -1);
  return { entries: records.map(parseEntry), cut };
}

/**
 * Runs git on the repository itself, not on a working copy: from its own folder, as a bare one.
 *
 * `--attr-source` names an empty tree, so `.gitattributes` has no say. Otherwise the author of a
 * change could mark every source file as binary, and the search would pass over them in silence.
 * `--no-lazy-fetch` keeps a partial copy from asking a server for what it lacks.
 */
export function askGit(
  { program, gitFolder, commit }: Snapshot,
  args: readonly string[],
  signal: AbortSignal,
  maxBytes = 10_000,
): Promise<GitAnswer> {
  const always = [
    `--git-dir=${gitFolder}`,
    "--bare",
    "--no-pager",
    "--no-lazy-fetch",
    `--attr-source=${emptyTree(commit)}`,
  ];
  return runGit(
    { program, folder: gitFolder, args: [...always, ...args], maxBytes },
    signal,
  );
}

/** Git knows this object without storing it. Its name depends on how the repository names objects. */
export function emptyTree(commit: CommitSha): string {
  return commit.length === 40
    ? "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
    : "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321";
}

/** The output of a call that must succeed. */
export function outputOf(answer: GitAnswer): {
  readonly out: Buffer;
  readonly cut: boolean;
} {
  if (answer.kind === "cut") return { out: answer.out, cut: true };
  const { exit, out, err } = endedOf(answer);
  if (exit === 0) return { out, cut: false };
  throw new GitFailure("git failed", `exit ${exit}, ${err}`);
}

/** A call that may answer no, but must answer. */
export function endedOf(
  answer: GitAnswer,
): GitAnswer & { readonly kind: "ended" } {
  if (answer.kind === "ended") return answer;
  throw new GitFailure(
    "git failed",
    answer.kind === "cut" ? "it wrote too much" : "it took too long",
  );
}

/** `100644 blob <object> <bytes>\t<path>`, where only a file or a link has a size. */
function parseEntry(record: string): Entry {
  const [, mode, object = "", size, path = ""] =
    /^(\d+) \w+ ([0-9a-f]+) +(\d+|-)\t(.*)$/s.exec(record) ?? [];
  if (mode === "040000") return { kind: "folder", path };
  if (mode === "160000") return { kind: "submodule", path };
  if (mode === undefined || size === "-") {
    throw new GitFailure("git failed", "a list of files that cannot be read");
  }
  return {
    kind: mode === "120000" ? "link" : "file",
    path,
    object,
    bytes: Number(size),
  };
}
