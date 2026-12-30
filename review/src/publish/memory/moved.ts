import type { CommitSha } from "../../git/commit.ts";
import { askGit } from "../../git/snapshot.ts";
import { openFetched, type CodePlace } from "../fetched.ts";
import { asKept, type WhereNow } from "./shown.ts";

const MAX_LIST_BYTES = 4_000_000;

/**
 * Asks git which files have another name in `commit` than they had in each of the earlier ones. An
 * earlier commit that is not here, after a push that threw it away, has no answer: a finding then
 * comes as new, and nobody misses it.
 */
export async function renamedSince(
  earlier: ReadonlySet<CommitSha>,
  commit: CommitSha,
  place: CodePlace,
  signal: AbortSignal,
): Promise<WhereNow> {
  const renames = new Map<CommitSha, ReadonlyMap<string, string>>();
  // Most pushes give no file another name, so there is nothing to ask.
  const opened =
    earlier.size === 0 ? undefined : await openFetched(commit, place, signal);
  if (opened?.ok === true)
    for (const before of earlier) {
      const answer = await askGit(
        opened.fetched.snapshot,
        [
          ...["diff-tree", "-r", "-z", "--name-status"],
          // The second one also finds a file that moved and left something short under its old name.
          ...["--find-renames", "--break-rewrites"],
          before,
          commit,
        ],
        signal,
        MAX_LIST_BYTES,
      );
      if (answer.kind !== "ended" || answer.exit !== 0) continue;
      renames.set(before, renamesIn(answer.out.toString("utf8")));
    }
  return (since, path) => renames.get(since)?.get(path);
}

/**
 * A letter with a number, and one path or two, each ended by a zero byte. A copy counts only when the
 * old file was written anew, which git says by a number behind its `M`: else the old text is still there.
 */
function renamesIn(out: string): ReadonlyMap<string, string> {
  const fields = out.split("\0").values();
  const next = (): string => fields.next().value ?? "";
  const renamed = new Map<string, string>();
  const copied: (readonly [string, string])[] = [];
  const anew = new Set<string>();
  for (let status = next(); status !== ""; status = next()) {
    const path = next();
    if (/^M\d/.test(status)) anew.add(path);
    if (status.startsWith("R")) renamed.set(asKept(path), next());
    if (status.startsWith("C")) copied.push([path, next()]);
  }
  for (const [was, is] of copied)
    if (anew.has(was)) renamed.set(asKept(was), is);
  return renamed;
}
