import { createHash } from "node:crypto";
import { startMask } from "../finding/clean/keys.ts";
import { byRank } from "../finding/finding.ts";
import type { CommitSha } from "../git/commit.ts";
import { readChange, type Change } from "../git/change/change.ts";
import type { Snapshot } from "../git/snapshot.ts";
import type { ModelConnection } from "../model/ask.ts";
import { startMeter, type RunMeter } from "../model/meter.ts";
import { sumOf } from "../model/prices.ts";
import {
  whyNotVerified,
  type Outcome,
  type RunRecord,
  type VerifiedFinding,
} from "../record/record.ts";
import {
  noteSpending,
  storeRecord,
  type RecordPlace,
  type StoreProblem,
} from "../record/store.ts";
import { settingsOf, type ReviewerDefinition } from "../reviewer/definition.ts";
import type { Reviewer } from "../reviewer/reviewer.ts";
import { whatBroke } from "./conversation.ts";
import { checkProposals } from "./finder/check.ts";
import {
  proposeFindings,
  toldToFinder,
  type FinderEnd,
} from "./finder/finder.ts";
import { readOnlyTools } from "./read-only-tools.ts";
import type { Reach } from "./tools/answers.ts";
import { selectFindings } from "./selection.ts";
import { toldToVerifier } from "./verifier/verifier.ts";
import { verifyFindings } from "./verifier/verify-findings.ts";

/** What to review, and by which reviewer. */
export interface ReviewOrder {
  readonly head: Snapshot;
  readonly base: CommitSha;
  readonly reviewer: Reviewer;
  /** In milliseconds, when it was ordered before the code was there. The later order counts. */
  readonly beganAt?: number;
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
  const startedAt = new Date(order.beganAt ?? Date.now()).toISOString();
  const started = performance.now();
  const { head, base } = order;
  const { definition, sources } = order.reviewer;
  const meter = noteSpending(startMeter(definition.limits, cancel), place, {
    startedAt,
    repository: head.gitFolder,
    base,
    head: head.commit,
  });
  const result = await review(connection, order, meter);
  const attempts = meter.attempts();
  const { microDollars, costKnown } = meter.spent();
  const record: RunRecord = {
    format: 4,
    startedAt,
    tookMs: Math.round(performance.now() - started),
    repository: head.gitFolder,
    base,
    head: head.commit,
    ...result,
    settings: settingsOf(definition),
    sources,
    instructionsHash: instructionsHash(definition, head),
    attempts,
    tokens: sumOf(attempts.map(({ tokens }) => tokens)),
    microDollars,
    costKnown,
  };
  const stored = await storeRecord(place, record);
  return stored.ok ? { ok: true, record } : stored;
}

/**
 * Names everything the agents are told before they see a change: their tasks, the forms of their
 * answers, and their tools. Another word in any of them gives another hash.
 */
export function instructionsHash(
  definition: ReviewerDefinition,
  head: Snapshot,
): string {
  const tools = readOnlyTools(head, [], {
    closed: { patterns: [], files: new Set() },
    onRead: () => {},
    onDiffRead: () => {},
    onClosed: () => {},
    mask: startMask(),
  }).map(({ name, description, inputSchema }) => [
    name,
    description,
    inputSchema,
  ]);
  const told = JSON.stringify([
    toldToFinder(definition),
    toldToVerifier(definition.verifier),
    tools,
  ]);
  return createHash("sha256").update(told).digest("hex");
}

type Result = Pick<
  RunRecord,
  | "comparedWith"
  | "outcome"
  | "files"
  | "findings"
  | "selection"
  | "dropped"
  | "missing"
  | "maskedKeys"
  | "masked"
>;

async function review(
  connection: ModelConnection,
  order: ReviewOrder,
  meter: RunMeter,
): Promise<Result> {
  if (order.reviewer.definition.mode === "off") return without({ kind: "off" });
  const mask = startMask();
  const asked = new Set<string>();
  const onClosed = (path: string): void => void asked.add(path);
  const { files, ...result } = await think(
    connection,
    { ...order, onClosed, mask },
    meter,
  );
  return {
    ...result,
    files: { ...files, closedAsked: [...asked] },
    maskedKeys: mask.count(),
    masked: mask.places(),
  };
}

/** What both agents make of the change. */
async function think(
  connection: ModelConnection,
  {
    head,
    base,
    reviewer: { definition },
    onClosed,
    mask,
  }: ReviewOrder & Pick<Reach, "onClosed" | "mask">,
  meter: RunMeter,
): Promise<Result> {
  let change: Change | undefined;
  try {
    const { paths, closedPaths, kinds, verifier, maxFindings } = definition;
    const got = await readChange(
      head,
      { base, paths, closed: closedPaths },
      meter.signal,
    );
    if (!got.ok)
      return without({ kind: "failed", reason: got.reason, detail: "" });
    ({ change } = got);
    if (change.files.length === 0)
      return without({ kind: "nothing to review" }, change);

    const input = { definition, change, head, onClosed, mask };
    const { end, ...reading } = await proposeFindings(connection, input, meter);
    if (end.kind !== "answered") return without(end, change, reading);
    const { missing } = end.value;
    const { kept, dropped } = checkProposals(end.value, { kinds, change });
    const findings = await verifyFindings(
      connection,
      { verifier, change, head, onClosed, mask },
      // From here on in this order. The run may reach a limit before the second agent saw all of them.
      kept.toSorted(byRank),
      meter,
    );
    const outcome = outcomeOf(end.model, findings);
    return {
      ...without(outcome, change, reading),
      findings,
      dropped,
      missing,
      // A review that did not happen shows nothing, whatever was confirmed in it.
      ...(outcome.kind === "done"
        ? { selection: selectFindings(findings, { most: maxFindings, change }) }
        : {}),
    };
  } catch (error) {
    return without(whatBroke(error, meter), change);
  }
}

/**
 * A review with verdicts happened, even if some are missing. One in which not a single finding got a
 * verdict did not, and neither did one a person stopped.
 */
function outcomeOf(
  answeredBy: string,
  findings: readonly VerifiedFinding[],
): Outcome {
  const missing = whyNotVerified(findings);
  // What ended the run is the reason of the last one.
  const last = missing.at(-1);
  if (last === undefined) return { kind: "done", answeredBy };
  const stopped = last.kind === "stopped" && last.by === "cancelled";
  return stopped || missing.length === findings.length
    ? last
    : { kind: "done", answeredBy };
}

/** A result with no findings in it. */
function without(
  outcome: Outcome,
  change?: Change,
  reading: Omit<FinderEnd, "end"> = { read: [], stoppedEarly: false },
): Result {
  return {
    comparedWith: change?.base,
    outcome,
    files: {
      changed: change?.files.map(({ path }) => path) ?? [],
      leftOut: change?.leftOut ?? [],
      closed: change?.closed.changed.map(({ path }) => path) ?? [],
      closedInDoubt: change?.closedInDoubt ?? 0,
      ...reading,
    },
    findings: [],
    selection: { shown: [], leftOut: [] },
    dropped: [],
    missing: [],
  };
}
