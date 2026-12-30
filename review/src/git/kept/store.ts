import { randomUUID } from "node:crypto";
import {
  access,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { GitAnswer } from "../process.ts";
import { endedOf } from "../snapshot.ts";
import type { IsOurs } from "./lock.ts";

/** A file with the names of commits. Of the same name in every bare repository. */
const NAMES = "packed-refs";
const BENCHES = "incoming";
/** Written when nothing is left to tidy up. The next fetch removes it. */
const TIDY = "tidy";
const RETRIES = 20;

/** Git in one folder, with settings of ours. */
export type GitIn = (
  folder: string,
  ...args: readonly string[]
) => Promise<GitAnswer>;

/** The name of each commit, and which one it is. */
export type CommitsByName = ReadonlyMap<string, string>;

/**
 * Git never writes into the folder others read. A git whose starter was killed goes on for as long as it
 * likes, and nobody can say later which one it was. So each writes into a small repository of its own,
 * the bench, which sees what the folder has. We move what it made, and a killed process moves nothing.
 *
 * Only for whoever is alone in the folder: benches that are there belonged to the dead.
 */
export async function atBench<T>(
  store: string,
  git: GitIn,
  work: (bench: string) => Promise<T>,
): Promise<T> {
  const benches = join(store, BENCHES);
  await removeAll(benches);
  const bench = join(benches, randomUUID().slice(0, 8));
  await mkdir(bench, { recursive: true, mode: 0o700 });
  try {
    // An empty template: without it the hooks installed on this computer would come along.
    const { exit, err } = endedOf(
      await git(bench, "init", "--quiet", "--bare", "--template=", "."),
    );
    if (exit !== 0) throw new Error(err);
    // A whole repository before anybody looks into it, also when somebody was killed here before. Its
    // settings are written anew, so nothing that got into them stays.
    for (const folder of ["objects/pack", "refs"])
      await mkdir(join(store, folder), { recursive: true });
    for (const file of ["config", "HEAD"])
      await put(bench, join(store, file), await readFile(join(bench, file)));
    await mkdir(join(bench, "objects", "info"), { recursive: true });
    await writeFile(
      join(bench, "objects", "info", "alternates"),
      "../../../objects\n",
    );
    return await work(bench);
  } finally {
    await removeAll(benches);
  }
}

export async function readNames(
  folder: string,
  git: GitIn,
): Promise<CommitsByName> {
  const format = "--format=%(objectname) %(refname)";
  const { exit, out, err } = endedOf(
    await git(folder, "--git-dir=.", "for-each-ref", format),
  );
  if (exit !== 0) throw new Error(err);
  return new Map(
    out
      .toString("utf8")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => {
        const at = line.indexOf(" ");
        return [line.slice(at + 1), line.slice(0, at)];
      }),
  );
}

/** Makes what a fetch brought a part of the folder: first the commits, then their names. */
export async function takeIn(
  bench: string,
  store: string,
  names: CommitsByName,
): Promise<void> {
  await rm(join(store, TIDY), { force: true });
  await movePacks(bench, store);
  for (const [name, commit] of names) {
    const file = join(store, name);
    await mkdir(dirname(file), { recursive: true });
    await put(bench, file, `${commit}\n`);
  }
}

export const isTidy = (store: string): Promise<boolean> =>
  isThere(join(store, TIDY));

/**
 * Packs what these names lead to, and removes everything else: commits that were pushed over, pieces of
 * packs that a killed git left, locks of a git that is long gone. Answers false when somebody else took
 * over the folder in the meantime.
 */
export async function keepOnly(
  bench: string,
  {
    store,
    git,
    isOurs,
  }: {
    readonly store: string;
    readonly git: GitIn;
    readonly isOurs: IsOurs;
  },
  names: CommitsByName,
): Promise<boolean> {
  const lines = [...names].map(([name, commit]) => `${commit} ${name}\n`);
  await writeFile(join(bench, NAMES), lines.join(""));
  // Without `-l` it also takes what lies in the folder and not at the bench.
  const { exit, err } = endedOf(
    await git(bench, "--git-dir=.", "repack", "--quiet", "-a", "-d"),
  );
  if (exit !== 0) throw new Error(err);
  if (!(await isOurs())) return false;
  // From here on the folder is whole after each step, wherever we are killed.
  const packs = await movePacks(bench, store);
  await put(bench, join(store, NAMES), lines.join(""));
  await removeIn(join(store, "refs"), () => true);
  await removeIn(join(store, "objects"), (name) => name !== "pack");
  await removeIn(
    join(store, "objects", "pack"),
    (name) => !packs.includes(name),
  );
  await removeIn(store, (name) => name.endsWith(".lock"));
  await writeFile(join(store, TIDY), "");
  return true;
}

/** Answers with the names of the files, also of those that were there already. */
async function movePacks(
  bench: string,
  store: string,
): Promise<readonly string[]> {
  const from = join(bench, "objects", "pack");
  const isIndex = (name: string): number => Number(name.endsWith(".idx"));
  const files = (await readdir(from))
    .filter((name) => /^pack-[0-9a-f]+\.(pack|rev|idx)$/.test(name))
    // Git takes a pack for whole as soon as it sees its index.
    .toSorted((one, other) => isIndex(one) - isIndex(other));
  for (const name of files) {
    const to = join(store, "objects", "pack", name);
    // The name comes from what is in it. One that is there may be open.
    if (!(await isThere(to))) await move(join(from, name), to);
  }
  return files;
}

/** Whoever reads the file finds the old text or the new one, and never half of it. */
async function put(
  bench: string,
  file: string,
  text: string | Buffer,
): Promise<void> {
  const written = join(bench, "written");
  await writeFile(written, text, { flush: true });
  await move(written, file);
}

/** Windows moves nothing over a file that somebody reads. Git reads such a file for a moment. */
async function move(from: string, to: string): Promise<void> {
  for (let tries = 1; ; tries += 1) {
    try {
      return await rename(from, to);
    } catch (error) {
      if (tries === RETRIES || !isRefused(error)) throw error;
      await wait(50);
    }
  }
}

const isRefused = (error: unknown): boolean =>
  error instanceof Error &&
  "code" in error &&
  ["EPERM", "EACCES", "EBUSY"].includes(String(error.code));

async function removeIn(
  folder: string,
  which: (name: string) => boolean,
): Promise<void> {
  for (const name of (await readdir(folder)).filter(which))
    await rm(join(folder, name), {
      recursive: true,
      force: true,
      maxRetries: RETRIES,
    });
}

async function removeAll(folder: string): Promise<void> {
  try {
    await rm(folder, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // On Windows a git that was left behind keeps its bench for as long as it runs. The next one
    // who comes removes it.
  }
}

const isThere = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );
