import type { Dropped, Finding } from "../finding/finding.ts";
import { showInvisible } from "../finding/untrusted.ts";
import type { Stop } from "../model/meter.ts";
import type { Outcome, RunRecord } from "../record/record.ts";

/**
 * What a person reads about a run. Every number and every label comes from the record. Text of a
 * model stands indented, so that no line of it can pass for one of ours.
 */
export function reportOf(record: RunRecord): {
  readonly happened: boolean;
  readonly text: string;
} {
  const { outcome } = record;
  switch (outcome.kind) {
    case "done":
      return {
        happened: true,
        text: paragraphs(
          headline(record),
          ...record.findings.map(showFinding),
          notes(record),
          costs(record, outcome.answeredBy),
        ),
      };
    case "nothing to review":
      return {
        happened: true,
        text: paragraphs(nothingToReview(record), notes(record)),
      };
    case "stopped":
    case "failed":
      return {
        happened: false,
        text: paragraphs(
          noReview(reasonOf(outcome, record)),
          costs(record, record.settings.model),
        ),
      };
  }
}

/** One run among many, on one line, unless the reason of a failure needs more. */
export function shortReportOf(record: RunRecord): string {
  const { outcome, findings } = record;
  const cost = `${priceOf(record)}, ${duration(record.tookMs)}`;
  switch (outcome.kind) {
    case "done":
      return `${count(findings.length, "finding")}, ${cost}`;
    case "nothing to review":
      return `${nothingToReview(record)} ${cost}`;
    case "stopped":
    case "failed":
      return `did not happen: ${indent(reasonOf(outcome, record)).trimStart()}\n   ${cost}`;
  }
}

/** The one way to say it. The reason may quote a stranger. */
export function noReview(reason: string): string {
  return `The review did not happen: ${indent(reason).trimStart()}`;
}

const paragraphs = (...parts: readonly string[]): string =>
  parts.filter((part) => part !== "").join("\n\n");

function headline({ findings, files }: RunRecord): string {
  const all = files.changed.length + files.leftOut.length;
  const read = `read ${files.read.length} of ${all} files.`;
  if (findings.length === 0) return `No findings, ${read}`;
  return `${count(findings.length, "finding")}, ${read}
Nobody has verified ${findings.length === 1 ? "it" : "them"}: a model proposed ${findings.length === 1 ? "it" : "them"} and may be wrong.`;
}

function showFinding(finding: Finding, at: number): string {
  const { place, kind, severity, confidence } = finding;
  const lines =
    place.from === place.to ? place.from : `${place.from}-${place.to}`;
  const side = place.side === "old" ? " (before the change)" : "";
  return [
    `${at + 1}. ${showInvisible(place.path)}:${lines}${side}`,
    `   ${kind}, severity ${severity}, confidence ${confidence}`,
    indent(finding.problem.untrusted),
    indent(`Fails with: ${finding.failure.untrusted}`),
    indent(`What follows: ${finding.consequence.untrusted}`),
  ].join("\n");
}

function nothingToReview({ settings, files }: RunRecord): string {
  return files.leftOut.length === 0
    ? "Nothing to review: no file differs."
    : `Nothing to review: ${settings.id} reads none of the files.`;
}

/** What the reader has to know about the result besides the findings. */
function notes({ settings, files, dropped }: RunRecord): string {
  const read = new Set(files.read);
  const notRead = files.changed.filter((path) => !read.has(path));
  return [
    dropped.length === 0
      ? ""
      : `Dropped, and only in the record: ${whyDropped(dropped)}.`,
    named("Not read", notRead),
    named(`Left out by the settings of ${settings.id}`, files.leftOut),
  ]
    .filter((line) => line !== "")
    .join("\n");
}

const WHY: Readonly<Record<Dropped["why"], string>> = {
  "another kind": "of another kind",
  "outside the diff": "outside the diff",
  "no failure named": "that did not say how the code fails",
};

function whyDropped(dropped: readonly Dropped[]): string {
  const times = new Map<string, number>();
  for (const { why } of dropped)
    times.set(WHY[why], (times.get(WHY[why]) ?? 0) + 1);
  return [...times].map(([why, number]) => `${number} ${why}`).join(", ");
}

const MAX_NAMES = 10;

function named(what: string, paths: readonly string[]): string {
  if (paths.length === 0) return "";
  const more = paths.length - MAX_NAMES;
  const names = paths.slice(0, MAX_NAMES).map(oneLine).join(", ");
  return `${what}: ${names}${more > 0 ? `, and ${more} more` : ""}`;
}

function costs(record: RunRecord, model: string): string {
  return `${oneLine(model)}, ${priceOf(record)}, ${duration(record.tookMs)}`;
}

export function priceOf({
  microDollars,
  costKnown,
}: Pick<RunRecord, "microDollars" | "costKnown">): string {
  return `${costKnown ? "" : "at least "}$${dollars(microDollars, 4)}`;
}

function reasonOf(
  outcome: Outcome & { readonly kind: "stopped" | "failed" },
  record: RunRecord,
): string {
  if (outcome.kind === "stopped") return stopped(outcome.by, record);
  return whyFailed(outcome);
}

export function whyFailed({
  reason,
  detail,
}: Pick<Outcome & { readonly kind: "failed" }, "reason" | "detail">): string {
  return detail === "" ? REASONS[reason] : `${REASONS[reason]}\n${detail}`;
}

function stopped(by: Stop, { settings: { limits } }: RunRecord): string {
  switch (by) {
    case "cancelled":
      return "it was stopped.";
    case "turns":
      return `it reached its limit of ${limits.turns} answers of the model.`;
    case "time":
      return `it reached its limit of ${duration(limits.timeMs)}.`;
    case "money":
      return `it reached its limit of $${dollars(limits.microDollars, 2)}.`;
  }
}

const REASONS: Readonly<
  Record<(Outcome & { readonly kind: "failed" })["reason"], string>
> = {
  "no answer": "the model did not answer.",
  "budget spent": "the money for the model is spent.",
  "pass closed": "the other side did not accept the token.",
  "request refused": "the other side refused the request.",
  "model refused": "the model refused to answer. No other model was asked.",
  "answer cut": "the answer of the model was too long and has no end.",
  "answer unreadable": "the answer of the model cannot be read.",
  "no price": "the price of the model is not known.",
  "no common commit": "the two sides have no commit in common.",
  "too large": "the change is too large to read.",
  "something broke": "something broke on the way.",
};

export function indent(text: string): string {
  return showInvisible(text.replace(/\r\n?/g, "\n"))
    .trim()
    .split("\n")
    .map((line) => `   ${line}`.trimEnd())
    .join("\n");
}

const oneLine = (text: string): string =>
  showInvisible(text.replace(/\s+/g, " "));

export const count = (number: number, what: string): string =>
  `${number} ${what}${number === 1 ? "" : "s"}`;

export const dollars = (microDollars: number, digits: number): string =>
  (microDollars / 1_000_000).toFixed(digits);

export function duration(ms: number): string {
  const seconds = Math.round(ms / 1_000);
  const minutes = Math.floor(seconds / 60);
  if (minutes === 0) return `${seconds} s`;
  return seconds % 60 === 0
    ? `${minutes} min`
    : `${minutes} min ${seconds % 60} s`;
}
