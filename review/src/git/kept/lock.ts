import { createHash, randomUUID } from "node:crypto";
import { readFileSync, rmSync, statSync } from "node:fs";
import {
  readdir,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { filesBelow } from "./marks.ts";

/** So often whoever works in a folder says that it still does. */
const SIGN_MS = 5_000;
/** Without a sign for so long, it is dead. Its number would say less: another program may have it now. */
const DEAD_MS = 60_000;
const ASK_AGAIN_MS = 250;
/** Windows refuses for a moment to make a file anew that was just removed. */
const REFUSED_AT_MOST = 20;

export type Alone<T> =
  { readonly held: true; readonly value: T } | { readonly held: false };

/**
 * Whether the folder is still ours. It is not after this process stood still for so long that another
 * one took it for dead, such as while the computer slept. Ask before anything that others see.
 */
export type IsOurs = () => Promise<boolean>;

/**
 * Does the work when no other process of ours works in this folder, and waits for that. The file that
 * says so lies beside the folder, because the folder may go.
 */
export async function alone<T>(
  folder: string,
  /** So long it waits. With 0 it asks once. */
  limitMs: number,
  signal: AbortSignal,
  work: (isOurs: IsOurs) => Promise<T>,
): Promise<Alone<T>> {
  const file = `${folder}.lock`;
  const mine = randomUUID();
  const until = performance.now() + limitMs;
  let refused = 0;
  for (;;) {
    signal.throwIfAborted();
    const taken = await take(file, mine);
    if (taken.kind === "taken") break;
    if (taken.kind === "refused" && ++refused > REFUSED_AT_MOST)
      throw new Error(`${file} cannot be written`);
    if (taken.kind === "dead" && (await remove(file, taken.owner, isDead)))
      continue;
    if (performance.now() >= until) return { held: false };
    await wait(ASK_AGAIN_MS, undefined, { signal });
  }
  const isOurs: IsOurs = () =>
    readFile(file, "utf8").then(
      (owner) => owner === mine,
      () => false,
    );
  const sign = async (): Promise<void> => {
    const now = new Date();
    if (await isOurs()) await utimes(file, now, now);
  };
  const signs = setInterval(() => {
    sign().catch(() => {
      // It was taken from us in this moment.
    });
  }, SIGN_MS);
  try {
    return { held: true, value: await work(isOurs) };
  } finally {
    clearInterval(signs);
    // If it cannot be removed, it counts as dead after a minute.
    await remove(file, mine, () => true);
  }
}

type Taken =
  | { readonly kind: "taken" | "busy" | "refused" }
  | { readonly kind: "dead"; readonly owner: string };

async function take(file: string, mine: string): Promise<Taken> {
  try {
    await writeFile(file, mine, { flag: "wx", mode: 0o600 });
    return { kind: "taken" };
  } catch (error) {
    const code = codeOf(error);
    if (code !== "EEXIST" && code !== "EPERM" && code !== "EBUSY") throw error;
    try {
      const owner = await readFile(file, "utf8");
      const { mtimeMs } = await stat(file);
      return isOld(mtimeMs) ? { kind: "dead", owner } : { kind: "busy" };
    } catch {
      // It went in between, or Windows is still removing it.
      return { kind: code === "EEXIST" ? "busy" : "refused" };
    }
  }
}

/**
 * Removes the lock of this owner, and never one that somebody took after it. Two that found the same
 * dead one would else remove it one after the other, and the second one would remove the lock the first
 * has just taken. So whoever removes a lock first takes another one, which is named after its owner.
 * A lock of one owner goes only this way, so what is read here is still there a line later.
 */
async function remove(
  file: string,
  owner: string,
  mayGo: (file: string) => boolean,
): Promise<boolean> {
  const name = createHash("sha256").update(owner).digest("hex").slice(0, 16);
  const right = `${file}.${name}`;
  const taken = await take(right, randomUUID());
  // Somebody died in the middle of this very function.
  if (taken.kind === "dead") await remove(right, taken.owner, isDead);
  if (taken.kind !== "taken") return false;
  try {
    // At once, so that this process cannot be busy with something else in between.
    if (readFileSync(file, "utf8") !== owner || !mayGo(file)) return false;
    rmSync(file);
    return true;
  } catch {
    // Gone already, or Windows does not let it go now. The caller looks again.
    return false;
  } finally {
    rmSync(right, { force: true, maxRetries: 5 });
  }
}

const isDead = (file: string): boolean => isOld(statSync(file).mtimeMs);

const isOld = (signedAt: number): boolean => Date.now() - signedAt > DEAD_MS;

/**
 * What a git that was killed left locked. Only for whoever is alone in the folder: then nobody else
 * can have made it.
 */
export async function removeLeftLocks(folder: string): Promise<void> {
  const above = (await readdir(folder)).map((name) => join(folder, name));
  const locks = [...above, ...(await filesBelow(join(folder, "refs")))].filter(
    (file) => file.endsWith(".lock"),
  );
  for (const file of locks) await rm(file, { force: true });
}

function codeOf(error: unknown): unknown {
  return error instanceof Error && "code" in error ? error.code : undefined;
}
