import type { CommitSha } from "../git/commit.ts";
import { readChange, type Change } from "../git/change/change.ts";
import type { Snapshot } from "../git/snapshot.ts";
import type { ModelConnection } from "../model/ask.ts";
import { startMeter, type RunMeter } from "../model/meter.ts";
import { sumOf } from "../model/prices.ts";
import type { Outcome, RunRecord } from "../record/record.ts";
import {
  storeRecord,
  type RecordPlace,
  type StoreProblem,
} from "../record/store.ts";
import type { ReviewerDefinition } from "../reviewer/definition.ts";
import { checkProposals } from "./check.ts";
import { instructionsHash, proposeFindings } from "./finder/finder.ts";

/** What to review, and by which reviewer. */
export interface ReviewOrder {
  readonly head: Snapshot;
  readonly base: CommitSha;
  readonly definition: ReviewerDefinition;
  /** Below the limit of the definition, or none. */
  readonly timeLimitMs: number | undefined;
}

/**
 * One review from start to end. Whoever wants a review calls this: what a person runs, what is
 * measured, and what works by itself are the same.
 *
 * Every run that begins leaves a record, whatever happens in it. The result is handed on only when
 * its record is stored.
 */
export async function runReview(
  connection: ModelConnection,
  order: ReviewOrder,
  place: RecordPlace,
  cancel: AbortSignal,
): Promise<{ readonly ok: true; readonly record: RunRecord } | StoreProblem> {
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const { head, base, timeLimitMs } = order;
  const { task: _task, ...settings } = order.definition;
  const limits = {
    ...settings.limits,
    timeMs: timeLimitMs ?? settings.limits.timeMs,
  };
  const meter = startMeter(limits, cancel);
  const result = await review(connection, order, meter);
  const attempts = meter.attempts();
  const { microDollars, costKnown } = meter.spent();
  const record: RunRecord = {
    format: 1,
    startedAt,
    tookMs: Math.round(performance.now() - started),
    repository: head.gitFolder,
    base,
    head: head.commit,
    ...result,
    settings: { ...settings, limits },
    sources: {
      settings: "release",
      timeLimit: timeLimitMs === undefined ? "release" : "command line",
    },
    instructionsHash: instructionsHash(order.definition, head),
    attempts,
    tokens: sumOf(attempts.map(({ tokens }) => tokens)),
    microDollars,
    costKnown,
  };
  const stored = await storeRecord(place, record);
  return stored.ok ? { ok: true, record } : stored;
}

type Result = Pick<
  RunRecord,
  "comparedWith" | "outcome" | "files" | "findings" | "dropped"
>;

async function review(
  connection: ModelConnection,
  { head, base, definition }: ReviewOrder,
  meter: RunMeter,
): Promise<Result> {
  let change: Change | undefined;
  try {
    const { paths, kinds } = definition;
    const got = await readChange(head, { base, paths }, meter.signal);
    if (!got.ok)
      return without({ kind: "failed", reason: got.reason, detail: "" });
    ({ change } = got);
    if (change.files.length === 0)
      return without({ kind: "nothing to review" }, change);

    const input = { definition, change, head };
    const { end, read } = await proposeFindings(connection, input, meter);
    if (end.kind !== "answered") return without(end, change, read);
    const { kept, dropped } = checkProposals(end.value, { kinds, change });
    return {
      ...without({ kind: "done", answeredBy: end.model }, change, read),
      findings: kept,
      dropped,
    };
  } catch (error) {
    // The end of the run stops git in the middle, too. That is no failure of git.
    if (meter.signal.aborted)
      return without(
        { kind: "stopped", by: meter.stop() ?? "cancelled" },
        change,
      );
    // Whatever broke, the money is spent and the record has to say so.
    const detail = error instanceof Error ? error.message : String(error);
    return without(
      { kind: "failed", reason: "something broke", detail },
      change,
    );
  }
}

/** A result with no findings in it. */
function without(
  outcome: Outcome,
  change?: Change,
  read: readonly string[] = [],
): Result {
  return {
    comparedWith: change?.base,
    outcome,
    files: {
      changed: change?.files.map(({ path }) => path) ?? [],
      leftOut: change?.leftOut ?? [],
      read,
    },
    findings: [],
    dropped: [],
  };
}
