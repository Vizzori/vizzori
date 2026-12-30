import { NEVER_SILENT, type Dropped } from "../finding/finding.ts";
import { showInvisible } from "../finding/untrusted.ts";
import { SETTINGS_FILE } from "../collect/settings/file.ts";
import type { Stop } from "../model/meter.ts";
import type { Pause } from "../pause/pause.ts";
import type { Earlier, News } from "../publish/memory/shown.ts";
import type { Told } from "../record/read.ts";
import { whyNotVerified, type Outcome, type WhyNot } from "../record/record.ts";
import {
  indent,
  showEarlier,
  showFinding,
  showMissing,
  type Paragraph,
} from "./finding-text.ts";

/**
 * What a person reads about a run. Every number and every label comes from the record. Text of a
 * model stands indented, so that no line of it can pass for one of ours.
 */
export function reportOf(record: Told): {
  readonly failed: boolean;
  readonly text: string;
} {
  const { kind } = record.outcome;
  return {
    failed: kind === "stopped" || kind === "failed",
    text: paragraphsOf(record, [])
      .map((texts) => texts.join("\n"))
      .join("\n\n"),
  };
}

/**
 * What everybody who sees the pull request may read. What the other side said, or git, can name an
 * account or a folder of this computer, so it is only in the record.
 */
export function publicReportOf(
  record: Told,
  { fresh, leftOut, earlier }: News,
): readonly Paragraph[] {
  const { outcome } = record;
  return paragraphsOf(
    {
      ...record,
      outcome: outcome.kind === "failed" ? { ...outcome, detail: "" } : outcome,
      selection: { shown: fresh.map(({ finding }) => finding), leftOut },
    },
    earlier,
  );
}

/** Each finding has one of its own. */
function paragraphsOf(
  record: Told,
  earlier: readonly Earlier[],
): readonly Paragraph[] {
  const { outcome } = record;
  switch (outcome.kind) {
    case "done":
      return written(
        headline(record, earlier.length > 0),
        ...record.selection.shown.map((finding, at) =>
          showFinding(finding, at + 1),
        ),
        ...showEarlier(earlier, record.selection.shown.length),
        showMissing(record.missing ?? []),
        notes(record),
        costs(record, modelsIn(record, outcome.answeredBy)),
      );
    case "nothing to review":
      return written(
        nothingToReview(record),
        ...showEarlier(earlier),
        notes(record),
      );
    case "off":
      return written(isOff(record), ...showEarlier(earlier));
    case "stopped":
    case "failed":
      return written(
        noReview(reasonOf(outcome, record)),
        [whatWasProposed(record), ...whatIsNotSilent(record)].join("\n"),
        ...showEarlier(earlier),
        costs(record, record.settings.model),
      );
  }
}

const written = (
  ...paragraphs: readonly (string | Paragraph)[]
): readonly Paragraph[] =>
  paragraphs
    .filter((one) => one.length > 0)
    .map((one) => (typeof one === "string" ? [one] : one));

/** One run among many, on one line, unless the reason of a failure needs more. */
export function shortReportOf(record: Told): string {
  const { outcome } = record;
  const cost = `${priceOf(record)}, ${duration(record.tookMs)}`;
  switch (outcome.kind) {
    case "done":
      return `${proposalsOf(record)}, ${cost}`;
    case "nothing to review":
      return `${nothingToReview(record)} ${cost}`;
    case "off":
      return isOff(record);
    case "stopped":
    case "failed":
      return `did not happen: ${indent(reasonOf(outcome, record)).trimStart()}\n   ${cost}`;
  }
}

/** The one way to say it. The reason may quote a stranger. */
export function noReview(reason: string): string {
  return `The review did not happen: ${indent(reason).trimStart()}`;
}

/** With others below that people know already, it says that these are new. */
function headline(record: Told, others: boolean): string {
  const { findings, selection, files, missing = [] } = record;
  const shown = selection.shown.length;
  const { closed = [] } = files;
  const all = files.changed.length + files.leftOut.length + closed.length;
  const what = others ? "new finding" : "finding";
  const read = `read ${files.read.length} of ${all} files.`;
  return [
    ...(shown === 0
      ? [`No ${what}s, ${read}`]
      : [
          `${count(shown, what)}, ${read}`,
          `A second agent read the code and confirmed ${shown === 1 ? "it" : "each of them"}.`,
        ]),
    ...(files.stoppedEarly === true ? [STOPPED_EARLY] : []),
    ...(missing.length === 0 ? [] : [LACKED]),
    ...whatWasLeftOut(record),
    // Right below: a change nobody finished looking at must not pass for a clean one.
    ...tally(
      whyNotVerified(findings).map((why) => reasonWithoutDetail(why, record)),
    ).map(
      ([why, times]) =>
        `${count(times, "finding")} ${were(times)} not verified: ${why}`,
    ),
    ...whatIsNotSilent(record),
  ].join("\n");
}

const STOPPED_EARLY =
  "The reviewer was stopped before it had read all it wanted, to leave enough of the limits for verifying.";

const LACKED =
  "The reviewer did not have all it needed. What was missing stands below.";

function whatWasLeftOut({
  selection: { leftOut },
  settings: { maxFindings },
}: Told): readonly string[] {
  const { length } = leftOut;
  if (length === 0) return [];
  return [
    `${length} more ${were(length)} left out, because a review shows at most ${maxFindings}. ${inTheRecord(length)}`,
  ];
}

/**
 * What nobody confirmed is no defect, so this says neither where it is nor what it claims. The kind
 * is one of ours, and no word of a model.
 */
function whatIsNotSilent({ findings, dropped }: Told): readonly string[] {
  return NEVER_SILENT.flatMap((kind) => {
    const unchecked = dropped.filter(({ proposal }) => proposal.kind === kind);
    const verdicts = findings
      .filter(({ finding }) => finding.kind === kind)
      .map(({ verification }) => verification.kind)
      .filter((verdict) => verdict !== "confirmed");
    const number = verdicts.length;
    const what = `${kind.replace("-", " ")} finding`;
    return [
      ...(number === 0
        ? []
        : [
            `${count(number, what)} ${were(number)} not confirmed: ${numbered(verdicts)}. ${inTheRecord(number)}`,
          ]),
      ...(unchecked.length === 0
        ? []
        : [
            `${count(unchecked.length, what)} ${were(unchecked.length)} dropped before the second agent saw ${unchecked.length === 1 ? "it" : "them"}: ${whyDropped(unchecked)}. ${inTheRecord(unchecked.length)}`,
          ]),
    ];
  });
}

const whyDropped = (dropped: Told["dropped"]): string =>
  numbered(dropped.map(({ why }) => WHY[why]));

/** One that has a line of its own, by its kind. */
const isNeverSilent = (kind: string | undefined): boolean =>
  NEVER_SILENT.some((one) => one === kind);

const were = (number: number): string => (number === 1 ? "was" : "were");

const inTheRecord = (number: number): string =>
  `${number === 1 ? "It is" : "They are"} in the record.`;

function proposalsOf({ findings, selection, missing = [] }: Told): string {
  const others = findings.filter(
    ({ verification }) => verification.kind !== "confirmed",
  ).length;
  return [
    count(selection.shown.length, "finding"),
    ...(selection.leftOut.length === 0
      ? []
      : [`${selection.leftOut.length} left out`]),
    ...(others === 0 ? [] : [`${others} not confirmed`]),
    ...(missing.length === 0
      ? []
      : [`${count(missing.length, "thing")} missing`]),
  ].join(", ");
}

/** For a review that did not happen. What was proposed in it is only in the record. */
function whatWasProposed({ findings }: Told): string {
  if (findings.length === 0) return "";
  return `${count(findings.length, "finding")} ${were(findings.length)} proposed, and ${whyNotVerified(findings).length} not verified.`;
}

function isOff({ settings: { id }, sources: { mode } }: Told): string {
  const where =
    mode.from === "release"
      ? "this release"
      : mode.from === "service settings"
        ? "the settings of the service"
        : SETTINGS_FILE;
  return `${id} is off in ${where}. Nothing was reviewed.`;
}

function nothingToReview({ settings, files }: Told): string {
  if (files.leftOut.length > 0)
    return `Nothing to review: ${settings.id} reads none of the files.`;
  return (files.closed ?? []).length === 0
    ? "Nothing to review: no file differs."
    : "Nothing to review: every file that differs is closed.";
}

/** What the reader has to know about the result besides the findings. */
function notes(record: Told): string {
  const { settings, files, findings, dropped, maskedKeys = 0 } = record;
  const { closed = [], closedAsked = [] } = files;
  const read = new Set(files.read);
  const notRead = files.changed.filter((path) => !read.has(path));
  const others = findings
    // Those have a line of their own.
    .filter(({ finding }) => !isNeverSilent(finding.kind))
    .map(({ verification }) => verification.kind)
    .filter((kind) => kind === "refuted" || kind === "unsure");
  const silent = dropped.filter(
    ({ proposal }) => !isNeverSilent(proposal.kind),
  );
  return [
    others.length === 0
      ? ""
      : `Not confirmed, and only in the record: ${numbered(others)}.`,
    silent.length === 0
      ? ""
      : `Dropped, and only in the record: ${whyDropped(silent)}.`,
    named("Not read", notRead),
    named(`Left out by the settings of ${settings.id}`, files.leftOut),
    named("Closed, so no model saw it", closed),
    closedAsked.length === 0
      ? ""
      : `${count(closedAsked.length, "closed file")} that a model asked for ${were(closedAsked.length)} not opened.`,
    maskedKeys === 0
      ? ""
      : `${count(maskedKeys, "text")} that ${maskedKeys === 1 ? "looks" : "look"} like a key ${were(maskedKeys)} hidden from the model.`,
  ]
    .filter((line) => line !== "")
    .join("\n");
}

const WHY: Readonly<Record<Dropped["why"], string>> = {
  "another kind": "of another kind",
  "outside the diff": "outside the diff",
  "no failure named": "that did not say how the code fails",
  "cannot be read": "that nobody can read",
};

/** How often each of them is there, in the order they first appear. */
function tally(words: readonly string[]): readonly [string, number][] {
  const times = new Map<string, number>();
  for (const word of words) times.set(word, (times.get(word) ?? 0) + 1);
  return [...times];
}

/** Such as `2 refuted, 1 unsure`. */
export function numbered(words: readonly string[]): string {
  return tally(words)
    .map(([word, times]) => `${times} ${word}`)
    .join(", ");
}

const MAX_NAMES = 10;

function named(what: string, paths: readonly string[]): string {
  if (paths.length === 0) return "";
  const more = paths.length - MAX_NAMES;
  const names = paths.slice(0, MAX_NAMES).map(oneLine).join(", ");
  return `${what}: ${names}${more > 0 ? `, and ${more} more` : ""}`;
}

/** The second agent may have a model of its own. */
function modelsIn({ findings }: Told, first: string): string {
  const others = findings.flatMap(({ verification }) =>
    verification.kind === "not verified" ? [] : [verification.answeredBy],
  );
  return [...new Set([first, ...others])].join(" and ");
}

function costs(record: Told, model: string): string {
  return `${oneLine(model)}, ${priceOf(record)}, ${duration(record.tookMs)}`;
}

export function priceOf({
  microDollars,
  costKnown,
}: Pick<Told, "microDollars" | "costKnown">): string {
  return `${costKnown ? "" : "at least "}$${dollars(microDollars, 4)}`;
}

function reasonOf(why: WhyNot, record: Told): string {
  return why.kind === "stopped"
    ? `it ${stopped(why.by, record)}`
    : whyFailed(why);
}

/** On one line, beside other reasons. The record has the rest. */
function reasonWithoutDetail(why: WhyNot, record: Told): string {
  return why.kind === "stopped"
    ? `the review ${stopped(why.by, record)}`
    : REASONS[why.reason];
}

type Failed = Extract<Outcome, { readonly kind: "failed" }>;

export function whyFailed({
  reason,
  detail,
}: Pick<Failed, "reason" | "detail">): string {
  return detail === "" ? REASONS[reason] : `${REASONS[reason]}\n${detail}`;
}

function stopped(by: Stop, { settings: { limits } }: Told): string {
  switch (by) {
    case "cancelled":
      return "was stopped.";
    case "turns":
      return `reached its limit of ${limits.turns} answers of the model.`;
    case "time":
      return `reached its limit of ${duration(limits.timeMs)}.`;
    case "money":
      return `reached its limit of $${dollars(limits.microDollars, 2)}.`;
  }
}

const REASONS: Readonly<Record<Failed["reason"], string>> = {
  "no answer": "the model did not answer.",
  "asked too often": "the model gets too many requests.",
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

/** For a person who waits for the command. */
export const aboutPause = ({ asks, until }: Pause): string =>
  `${asks === "the model" ? "The model" : "The code host"} gets too many requests. It needs a pause of ${duration(until - Date.now())}.\n`;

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
