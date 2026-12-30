import { setTimeout as wait } from "node:timers/promises";
import type { Key } from "../access/access.ts";
import { keptCode } from "../code/kept.ts";
import type { CommitSha } from "../git/commit.ts";
import type { GitProgram } from "../git/process.ts";
import { fetchInto } from "../git/remote/fetch.ts";
import { findCommit, openSnapshot, type Snapshot } from "../git/snapshot.ts";
import { ACCOUNT, type PullRequestPlace } from "../host/code-host.ts";
import { patiently, type HostProblem, type Patience } from "../host/request.ts";
import type { Release } from "../reviewer/release.ts";
import {
  HOW_TO_MEND,
  lastGoodSettings,
  type Usable,
} from "./settings/repository/last-good.ts";
import { goesThere, hasLabel } from "./settings/repository/wishes.ts";

export type Collected =
  | {
      readonly ok: true;
      readonly head: Snapshot;
      readonly base: CommitSha;
      readonly settings: Usable;
      /** Somebody asked for no review, with the label of the settings. */
      readonly skipped:
        | {
            readonly label: string;
            /** Who set it, when the host says so. */
            readonly account: string | undefined;
          }
        | undefined;
      readonly fromFork: boolean;
    }
  | { readonly ok: false; readonly why: NotCollected };

export type NotCollected =
  | { readonly kind: "not read"; readonly problem: HostProblem }
  | { readonly kind: "not open" }
  /** To a branch for which nobody asked for reviews, and no person asked for this one. */
  | {
      readonly kind: "other branch";
      readonly branch: string;
      /** Of the newest settings. They may name the branch, and nobody can read it. */
      readonly mistake: string | undefined;
    }
  /** Somebody pushed in the meantime, each time it was read, or git still has the head before. */
  | { readonly kind: "head gone" }
  | { readonly kind: "no code"; readonly detail: string }
  /** It is not known which files are closed, or the settings ask for something that does not work yet. */
  | { readonly kind: "no settings"; readonly problem: string };

export interface Around {
  readonly state: string;
  readonly program: GitProgram;
  /** A person wants this review, so it happens whatever branch it goes to. */
  readonly asked: boolean;
  /** Hears which commit it is about as soon as that is known. More can go wrong from there on. */
  readonly onHead: (head: CommitSha) => void;
}

/**
 * Reads a pull request, stores its code as data below the folder `state`, and finds out how the main
 * branch wants it to be reviewed.
 */
export async function collect(
  { place, key }: { readonly place: PullRequestPlace; readonly key: Key },
  { state, program, asked, onHead }: Around,
  release: Release,
  patience: Patience,
): Promise<Collected> {
  const { signal } = patience;
  const kept = keptCode(state, place);
  const where = { folder: kept.folder, program };
  const whoSet = async (label: string): Promise<string | undefined> => {
    // Without a name the message says the rest all the same.
    const who = await patiently(
      () => place.whoLabelled(key, label, signal),
      patience,
    );
    return who.ok && ACCOUNT.holds(who.value) ? who.value : undefined;
  };
  // Somebody may push while the code comes, too. So it is read again, and not for ever.
  for (const pause of [0, ...patience.pauses.gitBehind]) {
    await wait(pause, undefined, { signal }).catch(() => {
      // Only a stop ends the pause early, and the next request says so.
    });
    const read = await patiently(() => place.read(key, signal), patience);
    if (!read.ok) return missing({ kind: "not read", problem: read });
    const { open, head, baseBranch, mainBranch, labels, fromFork } = read.value;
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
    const [base, main] = await Promise.all([
      findCommit(snapshot, kept.base, signal),
      findCommit(snapshot, kept.main, signal),
    ]);
    if (base === undefined || main === undefined)
      return missing({ kind: "no code", detail: "a branch without a commit" });
    // The newest settings, also for a base that is older. Else whoever opens a pull request could
    // choose a base from the time when the reviewer was off.
    const from = { ...snapshot, commit: main };
    const settings = await lastGoodSettings(from, release, signal);
    if (!settings.ok) {
      onHead(head);
      return missing({
        kind: "no settings",
        problem: `${settings.problem}\n${HOW_TO_MEND}`,
      });
    }
    onHead(head);
    const { wishes, mistake } = settings;
    const wanted =
      asked || baseBranch === mainBranch || goesThere(baseBranch, wishes);
    if (!wanted)
      return missing({ kind: "other branch", branch: baseBranch, mistake });
    const { skipLabel: label } = wishes;
    const skipped = hasLabel(labels, wishes)
      ? { label, account: await whoSet(label) }
      : undefined;
    return { ok: true, head: snapshot, base, settings, skipped, fromFork };
  }
  return missing({ kind: "head gone" });
}

const missing = (why: NotCollected): Collected => ({ ok: false, why });
