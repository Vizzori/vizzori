import { rm, stat } from "node:fs/promises";
import { runGit } from "../process.ts";
import { safeSettings, type FetchPlace } from "../remote/fetch.ts";
import { alone } from "./lock.ts";
import { markOf, readMarks } from "./marks.ts";
import { atBench, isTidy, keepOnly, readNames, type GitIn } from "./store.ts";

/** No review and no message about it takes that long after the code was fetched. */
const IN_USE_MS = 2 * 60 * 60_000;

const MAX_NAMES_BYTES = 100_000_000;

export type Cleaned =
  /** All of it was old. */
  | "deleted"
  /** What is old went, if there was something, and what no name leads to. The rest is packed. */
  | "kept"
  /** Somebody may be reading it. */
  | "in use";

/**
 * Deletes from a folder of `fetchInto` what was not fetched since `before`, and packs the rest: every
 * fetch adds a pack, a branch that was pushed over leaves its old commits, and git itself never tidies
 * up here.
 */
export async function cleanFetched(
  { folder, program }: FetchPlace,
  before: Date,
  signal: AbortSignal,
): Promise<Cleaned> {
  const slow = { ...program, timeLimitMs: program.outside.fetchLimitMs };
  const git: GitIn = (where, ...args) =>
    runGit(
      {
        program: slow,
        folder: where,
        args: [...safeSettings(folder), ...args],
        maxBytes: MAX_NAMES_BYTES,
      },
      signal,
    );
  const done = await alone(
    folder,
    0,
    signal,
    async (isOurs): Promise<Cleaned> => {
      const marks = await readMarks(folder);
      // Without a mark no fetch ever came to its end here.
      const last = Math.max(...marks.values());
      const newest = marks.size > 0 ? last : (await stat(folder)).mtimeMs;
      if (newest < before.getTime()) {
        await rm(folder, { recursive: true, force: true, maxRetries: 5 });
        return "deleted";
      }
      // A time that is still to come was written while the clock was wrong. It says nothing.
      if (Math.abs(Date.now() - newest) < IN_USE_MS) return "in use";
      const isOld = (name: string): boolean =>
        (marks.get(name) ?? 0) < before.getTime();
      const names = [...(await readNames(folder, git))];
      const kept = new Map(names.filter(([name]) => !isOld(name)));
      if (kept.size === names.length && (await isTidy(folder))) return "kept";
      return atBench(folder, git, async (bench) => {
        const done = await keepOnly(
          bench,
          { store: folder, git, isOurs },
          kept,
        );
        if (!done) return "in use";
        for (const name of marks.keys())
          if (isOld(name)) await rm(markOf(folder, name));
        return "kept";
      });
    },
  );
  return done.held ? done.value : "in use";
}
