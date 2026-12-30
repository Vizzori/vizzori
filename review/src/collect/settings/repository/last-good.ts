import { isCommitSha, type CommitSha } from "../../../git/commit.ts";
import { askGit, outputOf, type Snapshot } from "../../../git/snapshot.ts";
import type { Release } from "../../../reviewer/release.ts";
import type { Reviewer } from "../../../reviewer/reviewer.ts";
import { SETTINGS_FILE } from "../file.ts";
import { withClosed } from "../merge.ts";
import { readSettings } from "../read.ts";
import type { ClosedPathsRead } from "./closed-paths.ts";
import { NO_WISHES, type Wishes } from "./wishes.ts";

export type SettingsInUse =
  | Usable
  /** Nobody knows which files are closed, or what is asked for does not work yet. So no review may happen. */
  | { readonly ok: false; readonly problem: string };

export interface Usable {
  readonly ok: true;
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
 *
 * What the newest file closes counts all the same. When it is not certain what that is, there are no
 * settings: a slip must not open a file that somebody closed. And there are none when it asks for something
 * that does not work yet: with older settings nobody would notice that it does nothing.
 */
export async function lastGoodSettings(
  at: Snapshot,
  release: Release,
  signal: AbortSignal,
): Promise<SettingsInUse> {
  const newest = await readSettings(at, release, signal);
  if (newest.ok) return { ...newest, mistake: undefined };
  const { problem: mistake, closed } = newest;
  if (!closed.ok) return { ok: false, problem: whyNone(closed, mistake) };
  const used = (settings: Pick<Usable, "reviewers" | "wishes">): Usable => ({
    ok: true,
    wishes: settings.wishes,
    reviewers: withClosed(settings.reviewers, closed.paths, {
      from: "settings file",
    }),
    mistake,
  });
  for (const commit of await versionsBefore(at, signal)) {
    const older = await readSettings({ ...at, commit }, release, signal);
    if (older.ok) return used(older);
  }
  return used({ reviewers: release.reviewers, wishes: NO_WISHES });
}

/** What to do when there are no settings, for whoever waits for a review. */
export const HOW_TO_MEND =
  "Correct it or remove it on the main branch. The review happens again with the next push, or when a person starts vizzori review again.";

function whyNone(
  closed: Extract<ClosedPathsRead, { readonly ok: false }>,
  mistake: string,
): string {
  const { line } = closed;
  const why =
    "later" in closed
      ? `line ${line} of the settings gives ${closed.later} a value. That comes later and does not work yet, so take the value out. Until then`
      : `which files are closed cannot be read${line === undefined ? "" : `, in line ${line} of the settings`}. So`;
  return `${why} nothing goes to a model.\n${mistake}`;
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
