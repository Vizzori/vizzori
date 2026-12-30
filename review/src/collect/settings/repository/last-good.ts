import { isCommitSha, type CommitSha } from "../../../git/commit.ts";
import { askGit, outputOf, type Snapshot } from "../../../git/snapshot.ts";
import type { Release } from "../../../reviewer/release.ts";
import type { Reviewer } from "../../../reviewer/reviewer.ts";
import { SETTINGS_FILE } from "../file.ts";
import { readSettings } from "../read.ts";
import { NO_WISHES, type Wishes } from "./wishes.ts";

export interface SettingsInUse {
  /** At least one. Some may be off. */
  readonly reviewers: readonly Reviewer[];
  readonly wishes: Wishes;
  /** What is wrong with the newest ones, when these are older. */
  readonly mistake: string | undefined;
}

/** So many earlier versions are tried. Whoever mends a file does it within a few. */
const MOST_VERSIONS = 50;

/**
 * The settings at this commit. When they cannot be read, the last ones before it that can: a slip of
 * the pen on the main branch shall neither stop all reviews nor turn on a reviewer that was off. When
 * there never were any, those of the release.
 */
export async function lastGoodSettings(
  at: Snapshot,
  release: Release,
  signal: AbortSignal,
): Promise<SettingsInUse> {
  const newest = await readSettings(at, release, signal);
  if (newest.ok) return { ...newest, mistake: undefined };
  const { problem: mistake } = newest;
  for (const commit of await versionsBefore(at, signal)) {
    const older = await readSettings({ ...at, commit }, release, signal);
    if (older.ok) return { ...older, mistake };
  }
  return { reviewers: release.reviewers, wishes: NO_WISHES, mistake };
}

/** The commits of this branch that changed them, the newest first. */
async function versionsBefore(
  at: Snapshot,
  signal: AbortSignal,
): Promise<readonly CommitSha[]> {
  const args = ["log", "--first-parent", "--format=%H"];
  const which = [`--max-count=${MOST_VERSIONS}`, at.commit];
  const folder = SETTINGS_FILE.replace(/\/[^/]+$/, "");
  const { out } = outputOf(
    await askGit(at, [...args, ...which, "--", folder], signal),
  );
  return out.toString("utf8").split("\n").filter(isCommitSha);
}
