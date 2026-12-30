import { randomUUID } from "node:crypto";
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
 * Does the work when no other process of ours works in this folder, and waits for that. The file that
 * says so lies beside the folder, because the folder may go.
 *
 * Two that wait could take over from a dead one in the same moment. Then both work, and git, which
 * has locks of its own, refuses one of them.
 */
export async function alone<T>(
  folder: string,
  /** So long it waits. With 0 it asks once. */
  limitMs: number,
  signal: AbortSignal,
  work: () => Promise<T>,
): Promise<Alone<T>> {
  const file = `${folder}.lock`;
  const mine = randomUUID();
  const until = performance.now() + limitMs;
  let refused = 0;
  for (;;) {
    signal.throwIfAborted();
    const taken = await take(file, mine);
    if (taken === "taken") break;
    if (taken === "refused" && ++refused > REFUSED_AT_MOST)
      throw new Error(`${file} cannot be written`);
    if (taken === "dead") {
      await rm(file, { force: true });
      continue;
    }
    if (performance.now() >= until) return { held: false };
    await wait(ASK_AGAIN_MS, undefined, { signal });
  }
  const signs = setInterval(() => {
    const now = new Date();
    utimes(file, now, now).catch(() => {
      // Somebody took it for dead and removed it, such as after this computer slept.
    });
  }, SIGN_MS);
  try {
    return { held: true, value: await work() };
  } finally {
    clearInterval(signs);
    await release(file, mine);
  }
}

async function take(
  file: string,
  mine: string,
): Promise<"taken" | "busy" | "dead" | "refused"> {
  try {
    await writeFile(file, mine, { flag: "wx", mode: 0o600 });
    return "taken";
  } catch (error) {
    const code = codeOf(error);
    if (code !== "EEXIST" && code !== "EPERM" && code !== "EBUSY") throw error;
    const last = await stat(file).then(
      ({ mtimeMs }) => mtimeMs,
      () => undefined,
    );
    if (last === undefined) return code === "EEXIST" ? "busy" : "refused";
    return Date.now() - last > DEAD_MS ? "dead" : "busy";
  }
}

async function release(file: string, mine: string): Promise<void> {
  try {
    if ((await readFile(file, "utf8")) === mine) await rm(file);
  } catch {
    // It is gone. If it only cannot be removed, it counts as dead after a minute.
  }
}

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
