import type { Key } from "../access/access.ts";
import { keptCode, type KeptCode } from "../code/kept.ts";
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
import { patiently, type HostProblem, type Patience } from "../host/request.ts";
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
  /** Somebody pushed in the meantime, each time it was read. */
  | { readonly kind: "head gone" }
  | { readonly kind: "no code"; readonly detail: string };

export interface Around {
  readonly state: string;
  readonly program: GitProgram;
  /** Hears which commit it is about as soon as that is known. More can go wrong from there on. */
  readonly onHead: (head: CommitSha) => void;
}

/**
 * Reads a pull request, stores its code as data below the folder `state`, and finds out how the main
 * branch wants it to be reviewed.
 */
export async function collect(
  { place, key }: { readonly place: PullRequestPlace; readonly key: Key },
  { state, program, onHead }: Around,
  definition: ReviewerDefinition,
  patience: Patience,
): Promise<Collected> {
  const { signal } = patience;
  const kept = keptCode(state, place);
  const where = { folder: kept.folder, program };
  for (let time = 1; time <= MOST_READS; time++) {
    const read = await patiently(() => place.read(key, signal), patience);
    if (!read.ok) return missing({ kind: "not read", problem: read });
    const { open, head, baseBranch, mainBranch } = read.value;
    if (!open) return missing({ kind: "not open" });
    // Elsewhere the settings say whether anybody wants a word about it, and they are not here yet.
    if (baseBranch === mainBranch) onHead(head);

    const { url, headRef } = place.code;
    const names = [
      [headRef, kept.head],
      // The branch and not the commit the host names as the base: that one may be old, and then
      // what others did since would pass for a part of this pull request.
      [`refs/heads/${baseBranch}`, kept.base],
      [`refs/heads/${mainBranch}`, kept.main],
    ] as const;
    const fetched = await fetchInto(where, { url, key }, names, signal);
    if (!fetched.ok)
      return missing({ kind: "no code", detail: fetched.detail });
    const opened = await openSnapshot(where, head, signal);
    if (!opened.ok) continue;
    const { snapshot } = opened;
    // A push on top of it leaves the commit in the history, but its review could not be published.
    const newest = await findCommit(snapshot, kept.head, signal);
    if (newest !== head) continue;
    onHead(head);
    return withSettings(snapshot, kept, definition, signal);
  }
  return missing({ kind: "head gone" });
}

/** Somebody may push while the code comes. Then the pull request is read again, and not for ever. */
const MOST_READS = 3;

async function withSettings(
  snapshot: Snapshot,
  kept: KeptCode,
  definition: ReviewerDefinition,
  signal: AbortSignal,
): Promise<Collected> {
  const [base, main] = await Promise.all([
    findCommit(snapshot, kept.base, signal),
    findCommit(snapshot, kept.main, signal),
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
