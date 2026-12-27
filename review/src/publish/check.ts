import { access } from "node:fs/promises";
import type { KeptCode } from "../code/kept.ts";
import { checkProposal } from "../finding/check.ts";
import type { Finding, Kind } from "../finding/finding.ts";
import { readChange } from "../git/change/change.ts";
import type { GitProgram } from "../git/process.ts";
import { findCommit, openSnapshot } from "../git/snapshot.ts";
import type { Told } from "../record/read.ts";
import { confirmedIn } from "../record/record.ts";

export type LastCheck =
  | {
      readonly ok: true;
      /** It shows only what passed. */
      readonly record: Told;
      readonly withheld: number;
    }
  | { readonly ok: false; readonly problem: string };

/** What the check goes by. None of it comes from the record. */
export interface Measure {
  readonly code: KeptCode;
  readonly program: GitProgram;
  /** What the reviewer may report. */
  readonly kinds: readonly Kind[];
}

/**
 * Checks once more all that is about to be shown. The record was written by the process that read
 * the text of a stranger, so nothing in it counts only because it is there. What the code is, and
 * which commit is the newest, comes from what was fetched.
 */
export async function checkAgain(
  record: Told,
  { code, program, kinds }: Measure,
  signal: AbortSignal,
): Promise<LastCheck> {
  const isThere = await access(code.folder).then(
    () => true,
    () => false,
  );
  if (!isThere) return refused("the code was not fetched on this computer.");
  const where = { folder: code.folder, program };
  const opened = await openSnapshot(where, record.head, signal);
  if (!opened.ok) return refused(NOT_THE_NEWEST);
  const { snapshot } = opened;
  const [head, base] = await Promise.all([
    findCommit(snapshot, code.head, signal),
    findCommit(snapshot, code.base, signal),
  ]);
  if (head !== record.head || base === undefined)
    return refused(NOT_THE_NEWEST);

  const { selection, findings, settings } = record;
  const { shown } = selection;
  if (shown.length === 0) return { ok: true, record, withheld: 0 };
  const from = { base, paths: settings.paths };
  const read = await readChange(snapshot, from, signal);
  if (!read.ok) return refused("the change cannot be read again.");
  const { change } = read;
  const confirmed = new Set(confirmedIn(findings).map(whatItIs));
  const passed = shown.filter(
    (finding) =>
      confirmed.has(whatItIs(finding)) &&
      checkProposal(finding, { kinds, change }).ok,
  );
  return {
    ok: true,
    record: { ...record, selection: { ...selection, shown: passed } },
    withheld: shown.length - passed.length,
  };
}

const NOT_THE_NEWEST =
  "the record is not about the newest commit that was fetched.";

const refused = (problem: string): LastCheck => ({ ok: false, problem });

/** The words may differ: what is shown can hold those of a repeat as well. */
function whatItIs({ kind, place }: Finding): string {
  return JSON.stringify([kind, place.path, place.side, place.from, place.to]);
}
