import { toRepoPath, ROOT } from "../../git/path.ts";
import { listFolder, readObject, type Snapshot } from "../../git/snapshot.ts";
import type { Release } from "../../reviewer/release.ts";
import type { Reviewer } from "../../reviewer/reviewer.ts";
import { namesIn, readSettingsFile, SETTINGS_FILE } from "./file.ts";
import { withEntries } from "./merge.ts";
import {
  closedPathsIn,
  type ClosedPathsRead,
} from "./repository/closed-paths.ts";
import { NO_WISHES, type Wishes } from "./repository/wishes.ts";

export type SettingsRead =
  | {
      readonly ok: true;
      /** At least one. Some may be off. */
      readonly reviewers: readonly Reviewer[];
      readonly wishes: Wishes;
    }
  | {
      readonly ok: false;
      readonly problem: string;
      /** What it closes all the same. */
      readonly closed: ClosedPathsRead;
    };

const MAX_BYTES = 64_000;

/** Nobody has looked into the file. */
const NOBODY_KNOWS: ClosedPathsRead = { ok: false, line: undefined };

/** Every one reads the change anew and is paid for itself. */
const MOST_ON = 4;

/** The reviewers as the settings file of this commit wants them, or as the release has them. */
export async function readSettings(
  at: Snapshot,
  release: Release,
  signal: AbortSignal,
): Promise<SettingsRead> {
  const refused = (
    path: string,
    what: string,
    closed: ClosedPathsRead = NOBODY_KNOWS,
  ): SettingsRead => ({
    ok: false,
    closed,
    // Its whole name would be taken for a key and cut out of a message.
    problem: `the settings at commit ${at.commit.slice(0, 12)} cannot be used.\n${path}: ${what}`,
  });
  const path = toRepoPath(SETTINGS_FILE.replace(/\/[^/]+$/, ""));
  const folder = { path: path === ROOT ? undefined : path, recursive: false };
  const { entries } = await listFolder(at, folder, signal);
  const file = entries.find((entry) => entry.path === SETTINGS_FILE);
  if (file === undefined) {
    // Whoever wrote it believes that it works.
    const other = entries.find(({ path: name }) =>
      /\/review\.ya?ml$/i.test(name),
    );
    if (other === undefined)
      return { ok: true, reviewers: release.reviewers, wishes: NO_WISHES };
    const closed =
      other.kind === "file" && other.bytes <= MAX_BYTES
        ? closedPathsIn(
            (await readObject(at, other, signal)).toString("utf8"),
            namesIn(release),
          )
        : NOBODY_KNOWS;
    return refused(other.path, "the file must be called review.yaml", closed);
  }
  if (file.kind !== "file") return refused(SETTINGS_FILE, "it is no file");
  if (file.bytes > MAX_BYTES)
    return refused(
      SETTINGS_FILE,
      `it is too large, more than ${MAX_BYTES} bytes`,
    );
  const text = (await readObject(at, file, signal)).toString("utf8");
  const read = readSettingsFile(text, release);
  if (!read.ok)
    return refused(
      `${SETTINGS_FILE}, line ${read.line}`,
      read.problem,
      closedPathsIn(text, namesIn(release)),
    );
  const { reviewers: wanted, wishes, closedPaths } = read;
  const reviewers = withEntries(
    release,
    { entries: wanted, closedPaths },
    { from: "settings file", commit: at.commit },
  );
  const on = reviewers.filter(({ definition }) => definition.mode === "on");
  return on.length > MOST_ON
    ? refused(
        SETTINGS_FILE,
        `${on.length} reviewers are on, and at most ${MOST_ON} may be`,
        { ok: true, paths: closedPaths },
      )
    : { ok: true, reviewers, wishes };
}
