import type { CommitSha } from "../../git/commit.ts";
import { toRepoPath, ROOT } from "../../git/path.ts";
import { listFolder, readObject, type Snapshot } from "../../git/snapshot.ts";
import type { Release } from "../../reviewer/release.ts";
import type { Reviewer } from "../../reviewer/reviewer.ts";
import { readSettingsFile, SETTINGS_FILE } from "./file.ts";
import { withEntries } from "./merge.ts";

export type SettingsRead =
  /** At least one. Some may be off. */
  | { readonly ok: true; readonly reviewers: readonly Reviewer[] }
  | {
      readonly ok: false;
      /** The commit with the mistake, or none when no commit may be asked. */
      readonly commit: CommitSha | undefined;
      readonly problem: string;
    };

const MAX_BYTES = 64_000;

/** Every one reads the change anew and is paid for itself. */
const MOST_ON = 4;

/** The reviewers as the settings file of this commit wants them, or as the release has them. */
export async function readSettings(
  at: Snapshot,
  release: Release,
  signal: AbortSignal,
): Promise<SettingsRead> {
  const refused = (path: string, what: string): SettingsRead => ({
    ok: false,
    commit: at.commit,
    problem: `the settings cannot be used.\n${path}: ${what}`,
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
    return other === undefined
      ? { ok: true, reviewers: release.reviewers }
      : refused(other.path, "the file must be called review.yaml");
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
    return refused(`${SETTINGS_FILE}, line ${read.line}`, read.problem);
  const { reviewers: wanted, closedPaths } = read;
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
      )
    : { ok: true, reviewers };
}
