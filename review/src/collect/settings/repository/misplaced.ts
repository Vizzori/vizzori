import { ROOT, toRepoPath } from "../../../git/path.ts";
import {
  listFolder,
  type Entry,
  type Snapshot,
} from "../../../git/snapshot.ts";
import { slipsBetween } from "../../../shape/near.ts";
import { SETTINGS_FILE } from "../file.ts";

/** The folder of the one file we read. It is ours. */
const [FOLDER = ""] = SETTINGS_FILE.split("/");

/** Such as `vizzori` and `.vizori`. */
const MOST_SLIPS = 2;

/** All the places where somebody may have put the settings who believes that they work there. */
const OTHER_PLACES: {
  /** Whatever lies in our folder, besides the file. */
  readonly inOurs: (path: string) => boolean;
  /** Something in the root that is no folder: `.vizzori.yaml`, or `.vizzori` itself. */
  readonly inRoot: (name: string) => boolean;
  /** A folder in the root with a name like ours, and then the file in it. */
  readonly folder: (name: string) => boolean;
  readonly inFolder: (name: string) => boolean;
} = {
  inOurs: (path) => path !== SETTINGS_FILE,
  inRoot: (name) =>
    name.startsWith(".") &&
    slipsBetween(name.replace(/\.ya?ml$/i, ""), FOLDER) <= MOST_SLIPS,
  folder: (name) => name !== FOLDER && slipsBetween(name, FOLDER) <= MOST_SLIPS,
  inFolder: (name) => /^review\.ya?ml$/i.test(name),
};

/**
 * A file that looks like settings and that nobody reads. Without a word about it the files that it closes
 * would go to a model.
 */
export async function misplacedSettings(
  at: Snapshot,
  /** What lies in our folder. */
  ours: readonly Entry[],
  signal: AbortSignal,
): Promise<string | undefined> {
  const inOurs = ours.find(({ path }) => OTHER_PLACES.inOurs(path));
  if (inOurs !== undefined) return inOurs.path;
  const whole = { path: undefined, recursive: false };
  const { entries } = await listFolder(at, whole, signal);
  for (const { kind, path } of entries) {
    if (kind !== "folder") {
      if (OTHER_PLACES.inRoot(path)) return path;
      continue;
    }
    const folder = toRepoPath(path);
    if (!OTHER_PLACES.folder(path) || folder === ROOT) continue;
    const inside = await listFolder(
      at,
      { path: folder, recursive: false },
      signal,
    );
    const file = inside.entries.find(({ path: one }) =>
      OTHER_PLACES.inFolder(one.slice(path.length + 1)),
    );
    if (file !== undefined) return file.path;
  }
  return undefined;
}
