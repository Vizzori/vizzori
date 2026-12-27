import { createHash } from "node:crypto";
import { join } from "node:path";
import type { Key } from "../access/access.ts";
import type { CommitSha } from "../git/commit.ts";
import type { GitProgram } from "../git/process.ts";
import { fetchInto } from "../git/remote/fetch.ts";
import { findCommit, openSnapshot, type Snapshot } from "../git/snapshot.ts";
import type { PullRequestPlace } from "../host/code-host.ts";
import { patiently, type HostProblem } from "../host/request.ts";

export type Collected =
  | { readonly ok: true; readonly head: Snapshot; readonly base: CommitSha }
  | { readonly ok: false; readonly why: NotCollected };

export type NotCollected =
  | { readonly kind: "not read"; readonly problem: HostProblem }
  | { readonly kind: "not open" }
  /** Somebody pushed something else over it in the meantime. */
  | { readonly kind: "head gone" }
  | { readonly kind: "no code"; readonly detail: string };

/** Reads a pull request, and stores its code as data in a folder below `folder`. */
export async function collect(
  { place, key }: { readonly place: PullRequestPlace; readonly key: Key },
  {
    folder,
    program,
  }: { readonly folder: string; readonly program: GitProgram },
  signal: AbortSignal,
): Promise<Collected> {
  const read = await patiently(() => place.read(key, signal), signal);
  if (!read.ok) return missing({ kind: "not read", problem: read });
  const { open, head, baseBranch } = read.value;
  if (!open) return missing({ kind: "not open" });

  const { url, headRef } = place.code;
  const where = { folder: join(folder, folderFor(place)), program };
  const kept = `refs/vizzori/${place.number}`;
  const names = {
    [headRef]: `${kept}/head`,
    // The branch and not the commit the host names as the base: that one may be old, and then
    // what others did since would pass for a part of this pull request.
    [`refs/heads/${baseBranch}`]: `${kept}/base`,
  };
  const fetched = await fetchInto(where, { url, key }, names, signal);
  if (!fetched.ok) return missing({ kind: "no code", detail: fetched.detail });
  const opened = await openSnapshot(where, head, signal);
  if (!opened.ok) return missing({ kind: "head gone" });
  const base = await findCommit(opened.snapshot, `${kept}/base`, signal);
  if (base === undefined)
    return missing({ kind: "no code", detail: `no commit on ${baseBranch}` });
  return { ok: true, head: opened.snapshot, base };
}

const missing = (why: NotCollected): Collected => ({ ok: false, why });

/** The hash keeps apart what a name of a folder cannot, such as the same project on two hosts. */
function folderFor({ project, code }: PullRequestPlace): string {
  const hash = createHash("sha256").update(code.url).digest("hex");
  return `${project.replaceAll("/", "-").slice(-60)}-${hash.slice(0, 12)}`;
}
