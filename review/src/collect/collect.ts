import { createHash } from "node:crypto";
import { join } from "node:path";
import type { Key } from "../access/access.ts";
import type { CommitSha } from "../git/commit.ts";
import type { GitProgram } from "../git/process.ts";
import { fetchInto } from "../git/remote/fetch.ts";
import {
  findCommit,
  isPartOf,
  openSnapshot,
  type Snapshot,
} from "../git/snapshot.ts";
import type { PullRequestPlace } from "../host/code-host.ts";
import { patiently, type HostProblem } from "../host/request.ts";
import type { ReviewerDefinition } from "../reviewer/definition.ts";
import { readSettings, type SettingsRead } from "./settings/read.ts";

export type Collected =
  | {
      readonly ok: true;
      readonly head: Snapshot;
      readonly base: CommitSha;
      readonly settings: SettingsRead;
    }
  | { readonly ok: false; readonly why: NotCollected };

export type NotCollected =
  | { readonly kind: "not read"; readonly problem: HostProblem }
  | { readonly kind: "not open" }
  /** Somebody pushed something else over it in the meantime. */
  | { readonly kind: "head gone" }
  | { readonly kind: "no code"; readonly detail: string };

/**
 * Reads a pull request, stores its code as data in a folder below `folder`, and finds out how the
 * main branch wants it to be reviewed.
 */
export async function collect(
  { place, key }: { readonly place: PullRequestPlace; readonly key: Key },
  {
    folder,
    program,
  }: { readonly folder: string; readonly program: GitProgram },
  definition: ReviewerDefinition,
  signal: AbortSignal,
): Promise<Collected> {
  const read = await patiently(() => place.read(key, signal), signal);
  if (!read.ok) return missing({ kind: "not read", problem: read });
  const { open, head, baseBranch, mainBranch } = read.value;
  if (!open) return missing({ kind: "not open" });

  const { url, headRef } = place.code;
  const where = { folder: join(folder, folderFor(place)), program };
  const kept = `refs/vizzori/${place.number}`;
  const names = [
    [headRef, `${kept}/head`],
    // The branch and not the commit the host names as the base: that one may be old, and then
    // what others did since would pass for a part of this pull request.
    [`refs/heads/${baseBranch}`, `${kept}/base`],
    [`refs/heads/${mainBranch}`, `${kept}/main`],
  ] as const;
  const fetched = await fetchInto(where, { url, key }, names, signal);
  if (!fetched.ok) return missing({ kind: "no code", detail: fetched.detail });
  const opened = await openSnapshot(where, head, signal);
  if (!opened.ok) return missing({ kind: "head gone" });
  const { snapshot } = opened;
  const [base, main] = await Promise.all([
    findCommit(snapshot, `${kept}/base`, signal),
    findCommit(snapshot, `${kept}/main`, signal),
  ]);
  if (base === undefined || main === undefined)
    return missing({ kind: "no code", detail: "a branch without a commit" });
  // The newest settings, also for a base that is older. Else whoever opens a pull request could
  // choose a base from the time when the reviewer was off.
  const settings = (await isPartOf({ ...snapshot, commit: base }, main, signal))
    ? await readSettings({ ...snapshot, commit: main }, definition, signal)
    : NOT_ON_MAIN;
  return { ok: true, head: snapshot, base, settings };
}

const NOT_ON_MAIN: SettingsRead = {
  ok: false,
  commit: undefined,
  problem:
    "it does not go to the main branch, and only what is on the main branch says how to review.",
};

const missing = (why: NotCollected): Collected => ({ ok: false, why });

/** The hash keeps apart what a name of a folder cannot, such as the same project on two hosts. */
function folderFor({ project, code }: PullRequestPlace): string {
  const hash = createHash("sha256").update(code.url).digest("hex");
  return `${project.replaceAll("/", "-").slice(-60)}-${hash.slice(0, 12)}`;
}
