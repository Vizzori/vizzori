import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { runGit } from "../process.ts";
import { safeSettings, type FetchPlace } from "../remote/fetch.ts";
import { outputOf } from "../snapshot.ts";
import { alone, removeLeftLocks } from "./lock.ts";
import { markOf, readMarks } from "./marks.ts";

/** No review and no message about it takes that long after the code was fetched. */
const IN_USE_MS = 2 * 60 * 60_000;

export type Cleaned =
  /** All of it was old. */
  | "deleted"
  /** What is old went, if there was something. The rest is packed. */
  | "kept"
  /** Somebody may be reading it. */
  | "in use";

/**
 * Deletes from a folder of `fetchInto` what was not fetched since `before`, and packs the rest: every
 * fetch adds a pack, and git itself never tidies up here.
 */
export async function cleanFetched(
  { folder, program }: FetchPlace,
  before: Date,
  signal: AbortSignal,
): Promise<Cleaned> {
  const done = await alone(folder, 0, signal, async (): Promise<Cleaned> => {
    const marks = await readMarks(folder);
    // Without a mark no fetch ever came to its end here.
    const last = Math.max(...marks.values());
    const newest = marks.size > 0 ? last : (await stat(folder)).mtimeMs;
    if (newest < before.getTime()) {
      await rm(folder, { recursive: true, force: true });
      return "deleted";
    }
    if (Date.now() - newest < IN_USE_MS) return "in use";
    const git = async (...args: string[]): Promise<string> =>
      outputOf(
        await runGit(
          {
            program: { ...program, timeLimitMs: program.outside.fetchLimitMs },
            folder,
            args: ["--git-dir=.", ...safeSettings(folder), ...args],
            maxBytes: 4_000_000,
          },
          signal,
        ),
      ).out.toString("utf8");
    await removeLeftLocks(folder);
    const names = await git("for-each-ref", "--format=%(refname)");
    const old = names
      .split("\n")
      .filter(
        (name) => name !== "" && (marks.get(name) ?? 0) < before.getTime(),
      );
    for (const name of old) await git("update-ref", "-d", name);
    // Nobody reads here now, so what no name leads to can go at once.
    if (old.length > 0 || (await packsIn(folder)) > 1)
      await git("gc", "--quiet", "--prune=now");
    for (const [name, at] of marks)
      if (at < before.getTime()) await rm(markOf(folder, name));
    return "kept";
  });
  return done.held ? done.value : "in use";
}

async function packsIn(folder: string): Promise<number> {
  const files = await readdir(join(folder, "objects", "pack")).catch(() => []);
  return files.filter((name) => name.endsWith(".pack")).length;
}
