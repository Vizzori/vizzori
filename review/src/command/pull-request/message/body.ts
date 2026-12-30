import { SETTINGS_FILE } from "../../../collect/settings/file.ts";
import type { Part } from "../../../finding/clean/safe.ts";
import { NEVER_SILENT } from "../../../finding/finding.ts";
import type { CommitSha } from "../../../git/commit.ts";
import type { News } from "../../../publish/memory/shown.ts";
import type { OwnCheck } from "../../../publish/own-check/mark.ts";
import { partOfCheck } from "../../../publish/own-check/parts.ts";
import type { Told } from "../../../record/read.ts";
import { whyNotVerified, type WhyNot } from "../../../record/record.ts";
import { listMissing } from "../../finding-text.ts";
import {
  costs,
  lackedMuch,
  modelsIn,
  named,
  numbered,
  placesOf,
  tally,
  whoWasLast,
  type Agent,
} from "../../report.ts";
import { findingParts, fold } from "./findings.ts";
import type { Words } from "./words.ts";

/** What a message tells, whoever found it out. */
export interface Telling {
  /** Its name in the settings. Nothing when none has begun. */
  readonly reviewer: string | undefined;
  readonly commit: CommitSha;
  /** Where they came from. Nothing when none were read. */
  readonly settings: CommitSha | "the release" | undefined;
  readonly about: About;
  readonly news: News;
  readonly ownCheck: OwnCheck;
  /** What is wrong with the newest settings, when older ones were used. */
  readonly mistake: string | undefined;
  /** Sentences of ours that come before everything else. */
  readonly notices: readonly string[];
}

export type About =
  | {
      readonly kind: "record";
      readonly record: Told;
      /** The name of the run, for whoever has the records. */
      readonly run: string | undefined;
    }
  | { readonly kind: "reason"; readonly reason: string }
  /** By a label. Neither its name nor the one of the account can mean anything else in a message. */
  | {
      readonly kind: "skipped";
      readonly label: string;
      readonly account: string | undefined;
    };

/**
 * The message, from the top to the bottom. Outside a quotation stands only what we know ourselves: no
 * word of a model or of a stranger.
 */
export function bodyOf(telling: Telling, words: Words): readonly Part[] {
  const { about, news, notices, mistake } = telling;
  const { headline, parts } = headed(telling, words);
  return [
    { ours: words.opening(headline) },
    ...notices.map((ours) => ({ ours })),
    ...parts,
    ...(mistake === undefined
      ? []
      : [
          { ours: words.olderSettings(telling.settings) },
          { quoted: [[{ untrusted: mistake }]] },
        ]),
    ...findingParts(news, words),
    ...ownCheckParts(telling.ownCheck, words),
    ...(about.kind === "record" ? lackedParts(about.record, words) : []),
    ...fold(words.details, detailsOf(telling, words)),
  ];
}

interface Headed {
  readonly headline: string;
  readonly parts: readonly Part[];
}

function headed(telling: Telling, words: Words): Headed {
  const { about, commit } = telling;
  switch (about.kind) {
    case "record":
      return told(about.record, telling, words);
    case "reason":
      return {
        headline: words.didNotHappen,
        parts: [
          { ours: words.whyInBox(commit) },
          { quoted: [[{ untrusted: about.reason }]] },
        ],
      };
    case "skipped":
      return {
        headline: words.notReviewed,
        parts: [{ ours: words.skipped(about.label, about.account) }],
      };
  }
}

function told(record: Told, { commit, news }: Telling, words: Words): Headed {
  const { outcome, files, findings, sources, settings } = record;
  const { closed = [] } = files;
  const { id: reviewer } = settings;
  switch (outcome.kind) {
    case "done": {
      const { fresh, earlier } = news;
      const headline = words.findings(fresh.length, earlier.length > 0);
      return {
        headline,
        parts: [
          {
            ours: [
              words.read(
                files.read.length,
                files.changed.length + files.leftOut.length + closed.length,
                commit,
              ),
              ...(fresh.length === 0
                ? [words.noProof(earlier.length > 0)]
                : [words.agreed(fresh.length)]),
              ...(fresh.length + earlier.length === 0 ? [] : [words.boxes]),
            ].join(" "),
          },
          // Right below: a change nobody finished looking at must not pass for a clean one.
          ...listOf([
            ...(files.stoppedEarly === true ? [words.stoppedEarly] : []),
            ...(lackedMuch(record, fresh.length) ? [words.lackedMuch] : []),
            ...(news.leftOut.length === 0
              ? []
              : [words.leftOut(news.leftOut.length, settings.maxFindings)]),
            ...notChecked(record, words),
            ...notSilent(record, words),
          ]),
        ],
      };
    }
    case "nothing to review":
      return {
        headline: words.nothingToReview,
        parts: [
          {
            ours:
              files.leftOut.length > 0
                ? words.readsNone(reviewer)
                : closed.length > 0
                  ? words.allClosed
                  : words.noFile,
          },
        ],
      };
    case "off":
      return {
        headline: words.notReviewed,
        parts: [
          {
            ours: words.isOff(
              reviewer,
              sources.mode.from === "release"
                ? words.thisRelease
                : sources.mode.from === "service settings"
                  ? words.thisService
                  : `\`${SETTINGS_FILE}\``,
            ),
          },
        ],
      };
    case "stopped":
    case "failed":
      return {
        headline: words.didNotHappen,
        parts: [
          {
            ours: words.why(
              reasonOf(outcome, record, words, whoWasLast(record)),
              commit,
            ),
          },
          ...listOf([
            ...(findings.length === 0
              ? []
              : [
                  words.proposed(
                    findings.length,
                    whyNotVerified(findings).length,
                  ),
                ]),
            ...notSilent(record, words),
          ]),
        ],
      };
  }
}

const listOf = (lines: readonly string[]): readonly Part[] =>
  lines.length === 0
    ? []
    : [{ ours: lines.map((line) => `- ${line}`).join("\n") }];

function reasonOf(
  why: WhyNot,
  { settings }: Told,
  words: Words,
  who: Agent = "second agent",
): string {
  return why.kind === "stopped"
    ? words.stops(why.by, settings.limits) + words.onlyRead(why, who)
    : words.failures[why.reason];
}

/** Those about security or data loss have a line of their own, and count only there. */
function notChecked(record: Told, words: Words): readonly string[] {
  const others = record.findings.filter(
    ({ finding }) => !NEVER_SILENT.includes(finding.kind),
  );
  return tally(
    whyNotVerified(others).map((why) => reasonOf(why, record, words)),
  ).map(([why, times]) => words.notChecked(times, why));
}

/**
 * What nobody confirmed is no defect, so this says neither where it is nor what it claims. The kind
 * is one of ours, and no word of a model.
 */
function notSilent(record: Told, words: Words): readonly string[] {
  return NEVER_SILENT.flatMap((kind) => {
    const all = record.findings.filter(({ finding }) => finding.kind === kind);
    const name = words.kinds[kind].toLowerCase();
    const unread = record.dropped.filter(
      ({ proposal }) => proposal.kind === kind,
    );
    const unsure = all.filter(
      ({ verification }) => verification.kind === "unsure",
    ).length;
    return [
      ...(unsure === 0 ? [] : [words.unsure(unsure, name)]),
      ...tally(
        whyNotVerified(all).map((why) => reasonOf(why, record, words)),
      ).map(([why, times]) => words.seriousNotChecked(times, name, why)),
      ...(unread.length === 0
        ? []
        : [
            words.seriousDropped(
              unread.length,
              name,
              numbered(unread.map(({ why }) => words.drops[why])),
            ),
          ]),
    ];
  });
}

/** Below the findings: it is about who has to look, and not about what is wrong. */
function ownCheckParts(ownCheck: OwnCheck, words: Words): readonly Part[] {
  switch (ownCheck.kind) {
    case "same":
      return [];
    case "changed":
      return [
        { ours: words.checkChanged },
        { quoted: [ownCheck.files.map((untrusted) => ({ untrusted }))] },
      ];
    case "not known":
      return [{ ours: words.checkNotKnown(ownCheck.why) }];
  }
}

function lackedParts(record: Told, words: Words): readonly Part[] {
  const { missing = [], outcome } = record;
  // Of a review that did not happen it is only in the record, like its findings.
  if (missing.length === 0 || outcome.kind !== "done") return [];
  return fold(words.lacked(missing.length), [
    { quoted: [listMissing(missing).map((untrusted) => ({ untrusted }))] },
  ]);
}

function detailsOf(
  { reviewer, commit, settings, about }: Telling,
  words: Words,
): readonly Part[] {
  const run = about.kind === "record" ? about.run : undefined;
  const ours = [
    ...(reviewer === undefined ? [] : [words.reviewer(reviewer)]),
    words.commit(commit),
    ...(settings === undefined ? [] : [words.settings(settings)]),
    ...(run === undefined ? [] : [words.run(run)]),
  ].join(" · ");
  if (about.kind !== "record") return [{ ours }, { ours: words.noAnswers }];
  const { record } = about;
  const { outcome, files, findings, maskedKeys = 0, masked = [] } = record;
  const { closed = [], closedInDoubt = 0, closedAsked = [] } = files;
  const dropped = record.dropped.filter(
    ({ proposal }) => !NEVER_SILENT.some((kind) => kind === proposal.kind),
  );
  const others = findings
    .filter(({ finding }) => !NEVER_SILENT.includes(finding.kind))
    .flatMap(({ verification: { kind } }) =>
      kind === "refuted" || kind === "unsure" ? [words.verdicts[kind]] : [],
    );
  const ruledOut = NEVER_SILENT.flatMap((kind) => {
    const { length } = findings.filter(
      ({ finding, verification }) =>
        finding.kind === kind && verification.kind === "refuted",
    );
    const name = words.kinds[kind].toLowerCase();
    return length === 0 ? [] : [words.ruledOut(length, name)];
  });
  const read = new Set(files.read);
  const lines = [
    named(
      words.notRead,
      touchingTheCheckFirst(files.changed.filter((path) => !read.has(path))),
    ),
    named(words.notCovered, touchingTheCheckFirst(files.leftOut)),
    named(words.closed, touchingTheCheckFirst(closed)),
    ...(outcome.kind === "nothing to review" || outcome.kind === "off"
      ? []
      : [
          costs(
            record,
            outcome.kind === "done"
              ? modelsIn(record, outcome.answeredBy)
              : record.settings.model,
          ),
        ]),
  ].filter((line) => line !== "");
  return [
    { ours },
    { ours: words.noAnswers },
    ...listOf([
      ...ruledOut,
      ...(others.length === 0 ? [] : [words.notShown(numbered(others))]),
      ...(dropped.length === 0
        ? []
        : [
            words.dropped(numbered(dropped.map(({ why }) => words.drops[why]))),
          ]),
      ...(closedInDoubt === 0 ? [] : [words.closedInDoubt(closedInDoubt)]),
      ...(closedAsked.length === 0
        ? []
        : [words.closedAsked(closedAsked.length)]),
      ...(maskedKeys === 0 ? [] : [words.masked(maskedKeys)]),
    ]),
    ...(masked.length === 0
      ? []
      : [{ names: { untrusted: named(words.maskedAt, placesOf(masked)) } }]),
    ...(lines.length === 0
      ? []
      : [{ quoted: [lines.map((untrusted) => ({ untrusted }))] }]),
  ];
}

/** Only the first few are named, and a stranger who adds many files would choose which. */
const touchingTheCheckFirst = (paths: readonly string[]): readonly string[] =>
  paths.toSorted(
    (one, other) =>
      Number(partOfCheck(one) === undefined) -
      Number(partOfCheck(other) === undefined),
  );
