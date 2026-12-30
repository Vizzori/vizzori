import type { KeyMask } from "../../../finding/clean/keys.ts";
import { toRepoPath, ROOT } from "../../../git/path.ts";
import type { Match } from "../../../git/search.ts";
import { findEntry, readObject, type Snapshot } from "../../../git/snapshot.ts";

const MAX_FILE_BYTES = 5_000_000;
/** Of all files together that one search looks through once more. */
const MAX_BYTES = 20_000_000;
const AT_ONCE = 8;

const NOT_SHOWN =
  "[not shown here: too much to look through for keys. read_file shows a smaller file]";

/**
 * The lines a search found, without what looks like a key. A line alone does not tell: the name of a
 * password may stand in the one above it. So each file is looked through as a whole, as `read_file` does it.
 */
export async function foundLines(
  snapshot: Snapshot,
  matches: readonly Match[],
  mask: KeyMask,
  signal: AbortSignal,
): Promise<readonly string[]> {
  const paths = [...new Set(matches.map(({ path }) => path))];
  const files = new Map<string, readonly string[]>();
  let left = MAX_BYTES;
  const read = async (path: string): Promise<void> => {
    const known = toRepoPath(path);
    if (known === undefined || known === ROOT) return;
    const entry = await findEntry(snapshot, known, signal);
    if (entry?.kind !== "file" && entry?.kind !== "link") return;
    if (entry.bytes > Math.min(left, MAX_FILE_BYTES)) return;
    left -= entry.bytes;
    const text = (await readObject(snapshot, entry, signal)).toString("utf8");
    files.set(path, mask.hide(text, { path }).split("\n"));
  };
  for (let from = 0; from < paths.length; from += AT_ONCE)
    await Promise.all(paths.slice(from, from + AT_ONCE).map(read));
  return matches.map(
    ({ path, line }) =>
      files.get(path)?.[line - 1]?.replace(/\r$/, "") ?? NOT_SHOWN,
  );
}
