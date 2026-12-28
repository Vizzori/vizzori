import { access } from "node:fs/promises";
import type { KeptCode } from "../code/kept.ts";
import type { CommitSha } from "../git/commit.ts";
import type { GitProgram } from "../git/process.ts";
import { findCommit, openSnapshot, type Snapshot } from "../git/snapshot.ts";

/** Where it lies. */
export interface CodePlace {
  readonly code: KeptCode;
  readonly program: GitProgram;
}

/** The code of a pull request as it was fetched, and not as a record describes it. */
export interface Fetched {
  readonly snapshot: Snapshot;
  /** The newest commit of the branch it goes into. */
  readonly base: CommitSha;
}

export type OpenFetched =
  | { readonly ok: true; readonly fetched: Fetched }
  | { readonly ok: false; readonly problem: string };

/** Opens it only when `commit` is the newest one that was fetched. */
export async function openFetched(
  commit: CommitSha,
  { code, program }: CodePlace,
  signal: AbortSignal,
): Promise<OpenFetched> {
  const isThere = await access(code.folder).then(
    () => true,
    () => false,
  );
  if (!isThere)
    return {
      ok: false,
      problem: "the code was not fetched on this computer.",
    };
  const opened = await openSnapshot(
    { folder: code.folder, program },
    commit,
    signal,
  );
  if (!opened.ok) return NOT_THE_NEWEST;
  const { snapshot } = opened;
  const [head, base] = await Promise.all([
    findCommit(snapshot, code.head, signal),
    findCommit(snapshot, code.base, signal),
  ]);
  return head === commit && base !== undefined
    ? { ok: true, fetched: { snapshot, base } }
    : NOT_THE_NEWEST;
}

const NOT_THE_NEWEST = {
  ok: false,
  problem: "the newest commit that was fetched is another one.",
} as const;
