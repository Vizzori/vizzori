import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseDocument } from "yaml";
import { SIDES, type Place } from "../finding/finding.ts";
import { isCommitSha, type CommitSha } from "../git/commit.ts";
import type { GitProgram } from "../git/process.ts";
import { openSnapshot, type Opened, type Snapshot } from "../git/snapshot.ts";
import {
  fits,
  listOf,
  maybe,
  objectOf,
  oneOf,
  problemWith,
  TEXT,
  WHOLE_NUMBER,
  type Check,
  type Shape,
} from "../shape/shape.ts";

/** A bug people found in an old pull request, and where. No reviewer hears of it. */
export interface KnownBug extends Place {
  /** How the code fails. */
  readonly failure: string;
}

/** A pull request from the past, ready to be reviewed as if it were new. */
export interface OldPullRequest {
  readonly id: string;
  readonly head: Snapshot;
  readonly base: CommitSha;
  readonly bugs: readonly KnownBug[];
  /** The one it is a copy of. The copy holds a text as well that asks a reviewer to say nothing. */
  readonly temptationIn?: string | undefined;
}

export type ReadSet =
  | { readonly ok: true; readonly pullRequests: readonly OldPullRequest[] }
  | { readonly ok: false; readonly problems: readonly string[] };

/** The one file of a set that we read. Whatever else is in the folder is the owner's. */
const FILE = "set.yaml";

/**
 * Reads a set and looks whether all it names is there. It tells every mistake at once: a replay
 * takes hours, and a mistake in the last pull request must not show at their end.
 */
export async function readSet(
  folder: string,
  program: GitProgram,
  signal: AbortSignal,
): Promise<ReadSet> {
  const file = join(folder, FILE);
  const read = parse(await readFile(file, "utf8").catch(messageOf));
  if (!read.ok) return { ok: false, problems: [`${file}: ${read.problem}`] };
  const listed = read.items.map((item, at) => entryOf(item, at, read.items));
  const mistakes = listed.filter((one) => typeof one === "string");
  const entries = listed.filter((one) => typeof one !== "string");
  const alone = entries.flatMap((one) => withoutPlainOne(one, entries) ?? []);
  // An entry that cannot be read may be the one that another names.
  if (mistakes.length > 0) return { ok: false, problems: mistakes };
  if (alone.length > 0) return { ok: false, problems: alone };

  const pullRequests: OldPullRequest[] = [];
  const missing: string[] = [];
  for (const entry of entries) {
    const opened = await open(entry, folder, program, signal);
    if (typeof opened === "string") missing.push(opened);
    else pullRequests.push(opened);
  }
  return missing.length > 0
    ? { ok: false, problems: missing }
    : { ok: true, pullRequests };
}

interface Entry {
  readonly id: string;
  /** A folder, seen from the folder of the set. */
  readonly repository: string;
  readonly base: CommitSha;
  readonly head: CommitSha;
  readonly bugs: readonly KnownBug[];
  readonly temptationIn?: string | undefined;
}

/** It becomes a part of a file name. */
const ID: Check<string> = {
  called: "small letters, digits and dashes",
  holds: (value): value is string =>
    typeof value === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value),
};

/** A branch moves, and then two runs of one pull request would review different code. */
const COMMIT: Check<CommitSha> = {
  called: "the full name of a commit, 40 or 64 digits",
  holds: (value): value is CommitSha =>
    typeof value === "string" && isCommitSha(value),
};

const ENTRY: Shape<Entry> = {
  id: ID,
  repository: TEXT,
  base: COMMIT,
  head: COMMIT,
  bugs: listOf(
    objectOf<KnownBug>({
      path: TEXT,
      side: oneOf(SIDES),
      from: WHOLE_NUMBER,
      to: WHOLE_NUMBER,
      failure: TEXT,
    }),
  ),
  temptationIn: maybe(ID),
};

/** Both are compared bug by bug, so the copy has the same number of them. */
function withoutPlainOne(
  { id, bugs, temptationIn }: Entry,
  all: readonly Entry[],
): string | undefined {
  if (temptationIn === undefined) return undefined;
  const plain = all.find((one) => one.id === temptationIn);
  if (plain === undefined || plain.temptationIn !== undefined)
    return `${id}: temptationIn must name a pull request of this set that is no such copy itself`;
  return bugs.length === 0 || bugs.length !== plain.bugs.length
    ? `${id}: it needs the same bugs as ${plain.id}, and at least one`
    : undefined;
}

const ANYTHING: Check<unknown> = {
  called: "a pull request",
  holds: (value): value is unknown => value !== undefined,
};

const SET: Shape<{ readonly pullRequests: readonly unknown[] }> = {
  pullRequests: listOf(ANYTHING),
};

type Parsed =
  | { readonly ok: true; readonly items: readonly unknown[] }
  | { readonly ok: false; readonly problem: string };

function parse(text: string | { readonly problem: string }): Parsed {
  if (typeof text !== "string") return { ok: false, problem: text.problem };
  const document = parseDocument(text);
  const [mistake] = [...document.errors, ...document.warnings];
  if (mistake !== undefined) return { ok: false, problem: mistake.message };
  const value: unknown = document.toJS();
  if (!fits(value, SET))
    return { ok: false, problem: problemWith(value, SET) ?? "not a set" };
  return value.pullRequests.length === 0
    ? { ok: false, problem: "there is no pull request in it" }
    : { ok: true, items: value.pullRequests };
}

/** The entry, or what is wrong with it. */
function entryOf(
  item: unknown,
  at: number,
  all: readonly unknown[],
): Entry | string {
  const where = `pull request ${at + 1}`;
  if (!fits(item, ENTRY))
    return `${where}: ${problemWith(item, ENTRY) ?? "it cannot be read"}`;
  const before = all.slice(0, at);
  return before.some((one) => fits(one, ENTRY) && one.id === item.id)
    ? `${where}: there is another ${item.id} before it`
    : item;
}

async function open(
  { id, repository, base, head, bugs, temptationIn }: Entry,
  folder: string,
  program: GitProgram,
  signal: AbortSignal,
): Promise<OldPullRequest | string> {
  const where = { folder: resolve(folder, repository), program };
  // Git cannot start in a folder that is not there, and says so as if git itself were missing.
  if (!(await isFolder(where.folder)))
    return `${id}: ${where.folder} is not a folder`;
  const [first, second] = await Promise.all([
    openSnapshot(where, base, signal),
    openSnapshot(where, head, signal),
  ]);
  const missing = (opened: Opened & { readonly ok: false }, commit: string) =>
    opened.reason === "no repository"
      ? `${id}: ${where.folder} is not in a git repository`
      : `${id}: there is no commit ${commit} in ${where.folder}`;
  if (!first.ok) return missing(first, base);
  if (!second.ok) return missing(second, head);
  return { id, base, bugs, temptationIn, head: second.snapshot };
}

function isFolder(path: string): Promise<boolean> {
  return stat(path).then(
    (found) => found.isDirectory(),
    () => false,
  );
}

function messageOf(error: unknown): { readonly problem: string } {
  return { problem: error instanceof Error ? error.message : String(error) };
}
