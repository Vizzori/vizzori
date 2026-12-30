import type { Kind, Level } from "../../../finding/finding.ts";
import type { CommitSha } from "../../../git/commit.ts";
import type { Stop } from "../../../model/meter.ts";
import type { Language } from "../../../collect/settings/repository/wishes.ts";
import type { WhyNot } from "../../../record/record.ts";
import type { Gone } from "../../../publish/memory/gone.ts";
import type { RunLimits } from "../../../model/meter.ts";
import { NEEDED } from "../../finding-text.ts";
import {
  count,
  dollars,
  duration,
  onlyInDoubt,
  onlyRead,
} from "../../report.ts";

/** In small letters, as a part of a sentence. */
type Failure = Extract<WhyNot, { readonly kind: "failed" }>["reason"];

/** The whole name would be taken for a key by a program that looks for them. */
const short = (commit: CommitSha): string => `\`${commit.slice(0, 12)}\``;

const wereOrWas = (number: number): string => (number === 1 ? "was" : "were");

const problems = (number: number, kind: string): string =>
  number === 1
    ? `One possible ${kind} problem`
    : `${number} possible ${kind} problems`;

const FAILURES: Readonly<Record<Failure, string>> = {
  "no answer": "the model did not answer.",
  "asked too often": "the model gets too many requests.",
  "budget spent":
    "the money for reviews is used up. It is not about this pull request.",
  "pass closed":
    "vizzori was not let in to the model. Whoever runs vizzori here has to renew its key.",
  "request refused": "the model did not take the request of vizzori.",
  "model refused": "the model refused to answer. No other model was asked.",
  "answer cut": "the answer of the model was too long and has no end.",
  "answer unreadable": "the answer of the model cannot be read.",
  "no price": "the price of the model is not known.",
  "no common commit": "the two sides have no commit in common.",
  "too large": "the change is too large to read.",
  "something broke": "something broke on the way.",
};

/**
 * All that vizzori itself says in a pull request. The words of a model stand in a box, and what a
 * person reads on a terminal is in `report.ts`.
 *
 * It never says that an earlier finding was fixed: nobody checked that.
 */
const ENGLISH = {
  /** The first line of every message. */
  opening: (headline: string): string =>
    `**vizzori: ${headline}.** An AI wrote this message. It is advice and blocks nothing.`,
  findings: (number: number, others: boolean): string =>
    number === 0
      ? `no ${others ? "new " : ""}findings`
      : count(number, others ? "new finding" : "finding"),
  nothingToReview: "nothing to review",
  notReviewed: "not reviewed",
  didNotHappen: "the review did not happen",

  read: (read: number, changed: number, commit: CommitSha): string =>
    `Read ${read} of ${count(changed, "changed file")} at commit ${short(commit)}.`,
  noProof: (others: boolean): string =>
    others
      ? "That nothing new was found is no proof that there is nothing more."
      : "That nothing was found is no proof that there is nothing.",
  agreed: (number: number): string =>
    `A second agent read the code and agreed with ${number === 1 ? "it" : "each of them"}.`,
  /** An attacker can shape what a model says about a change. */
  boxes:
    "The boxes hold words of a model that read this change. Do not run commands or open addresses from them.",
  why: (reason: string, commit: CommitSha): string =>
    `Commit ${short(commit)} was not reviewed: ${reason}`,
  whyInBox: (commit: CommitSha): string =>
    `Commit ${short(commit)} was not reviewed. Why:`,
  skipped: (label: string, account: string | undefined): string =>
    `This pull request has the label \`${label}\`, which skips the review.${account === undefined ? "" : ` The account \`${account}\` set it.`} Without the label, the next review happens.`,
  olderSettings: (used: CommitSha | "the release" | undefined): string => {
    const which =
      used === undefined
        ? "older ones count"
        : used === "the release"
          ? "those of the release count"
          : `those of commit ${short(used)} count, the last ones that could be read`;
    return `**The settings cannot be read,** so ${which}. Somebody has to mend this:`;
  },
  isOff: (reviewer: string, where: string): string =>
    `\`${reviewer}\` is off in ${where}. Nothing was reviewed.`,
  thisRelease: "this release",
  thisService: "the settings of the service",
  noFile: "No file differs.",
  allClosed: "Every file that differs is closed, so no model may see it.",
  readsNone: (reviewer: string): string =>
    `\`${reviewer}\` reads none of the changed files.`,

  stoppedEarly:
    "The agent was stopped before it had read all it wanted, to leave enough of the limits for checking what it found.",
  lackedMuch:
    "The agent did not have all it needed. What was missing stands below.",
  leftOut: (number: number, most: number): string =>
    `${number} more ${wereOrWas(number)} left out, because a review shows at most ${most}.`,
  /** One of these does not vanish in a number. */
  alsoConfirmed: (what: string, place: string): string =>
    `Confirmed, and left out: ${what} · ${place}`,
  proposed: (number: number, notChecked: number): string =>
    `${count(number, "finding")} ${wereOrWas(number)} proposed, and ${notChecked} not checked.`,
  notChecked: (number: number, reason: string): string =>
    `${count(number, "finding")} ${wereOrWas(number)} not checked by a second agent: ${reason}`,
  unsure: (number: number, kind: string): string =>
    `${problems(number, kind)} could not be confirmed or ruled out. It may be nothing.`,
  seriousNotChecked: (number: number, kind: string, reason: string): string =>
    `${problems(number, kind)} ${wereOrWas(number)} not confirmed, because nobody could check: ${reason}`,
  seriousDropped: (number: number, kind: string, why: string): string =>
    `${problems(number, kind)} ${wereOrWas(number)} dropped before a second agent looked: ${why}.`,
  ruledOut: (number: number, kind: string): string =>
    `${problems(number, kind)} ${wereOrWas(number)} not confirmed: a second agent looked and ruled ${number === 1 ? "it" : "them"} out.`,

  failsWith: "Fails with",
  whatFollows: "What follows",
  shownBefore: "**Shown before**",
  notLookedAt:
    "Nobody looked whether they are still there. The lines are those of the commit they were last found in.",
  ofAnother:
    'Those without "found again" were found by another reviewer, and this one has no say about them. Their lines are those of the commit they were last found in.',
  since: (commit: CommitSha, again: boolean | undefined): string =>
    `first shown for commit ${short(commit)}${again === true ? ", found again" : ""}`,
  notInFull: (number: number): string => `${number} more shown before`,
  missed: (number: number): string => `Not found again: ${number}`,
  nobodyKnowsWhy:
    "The reviewers that found these did not find them again. Nobody checked why.",
  more: (number: number): string => `and ${number} more`,

  checkChanged:
    "**Changed the check.** This pull request also changes files that check it. That is often as it should be. A person has to look at them:",
  checkNotKnown: (why: string): string =>
    `Whether it changed the check is not known: ${why}`,
  lacked: (number: number): string =>
    `What the agent could not judge: ${number}`,
  needs: NEEDED,

  /** Somebody would wait for an answer. */
  noAnswers: "Nobody reads answers to this message yet, so tell a person.",
  details: "How this was reviewed",
  reviewer: (name: string): string => `reviewer \`${name}\``,
  commit: (commit: CommitSha): string => `commit \`${commit}\``,
  settings: (from: CommitSha | "the release"): string =>
    from === "the release"
      ? "settings of the release"
      : `settings of commit \`${from}\``,
  /** For somebody who asks whoever has the records. */
  run: (name: string): string =>
    `run \`${name}\`, which whoever runs vizzori here can look up`,
  notShown: (what: string): string =>
    `Not shown, because the second agent did not agree: ${what}.`,
  dropped: (what: string): string => `Dropped before that: ${what}.`,
  verdicts: { refuted: "ruled out", unsure: "not sure" },
  drops: {
    "another kind": "of another kind",
    "outside the diff": "outside the diff",
    "no failure named": "that did not say how the code fails",
    "cannot be read": "that nobody can read",
  },
  notRead: "Not read",
  notCovered: "Left out by the settings",
  closed: "Closed, so no model saw it",
  closedInDoubt: onlyInDoubt,
  closedAsked: (number: number): string =>
    `${count(number, "closed file")} that a model asked for ${wereOrWas(number)} not opened.`,
  /** Before a list of files and lines. */
  maskedAt: "They stand in",
  masked: (number: number): string =>
    `${count(number, "text")} that ${number === 1 ? "looks" : "look"} like a key ${wereOrWas(number)} hidden from the model.`,

  /** A comment of its own: a host tells nobody when a message changes. */
  newAndSerious: (number: number, link: string): string =>
    `**vizzori:** ${number === 1 ? "a new finding" : `${number} new findings`} of high severity, [in the message](${link}).`,
  /** People wait for it when the message said that there was no review. */
  isDone: (link: string): string =>
    `**vizzori:** the review is done, [see the message](${link}).`,
  /** In place of a second message, when two reviews wrote their first one at the same time. */
  pointTo: (link: string): string =>
    `**vizzori:** two reviews ran at the same time. The result is in [the other message](${link}).`,

  notRemembered:
    "What this message showed before is not known: its record was changed or removed, or the key that signs it is a new one. So a finding may come as new again.",
  otherVersion:
    "What this message showed before is not known: another version of vizzori wrote it. So a finding may come as new again.",
  forgotten: (number: number): string =>
    `There is no room left to remember ${count(number, "earlier finding")}. Should one be found again, it comes as new.`,
  /** They never look again, so nobody could say of these findings that they are gone. */
  gone: ({ off, removed, findings }: Gone): string => {
    const say = (names: readonly string[], what: string): readonly string[] => {
      const all = names.map((name) => `\`${name}\``).join(", ");
      if (names.length === 0) return [];
      return names.length === 1
        ? [`The reviewer ${all} is ${what}.`]
        : [`The reviewers ${all} are ${what}.`];
    };
    const they = off.length + removed.length === 1 ? "it" : "they";
    return [
      ...say(off, "off"),
      ...say(removed, "not in the settings any more"),
      `${count(findings, "finding")} that only ${they} had found left this list.`,
    ].join(" ");
  },
  withheld: (number: number): string =>
    `${count(number, "finding")} did not pass the last check. ${number === 1 ? "It is" : "They are"} only in the record.`,

  kinds: {
    correctness: "Correctness",
    "error-handling": "Error handling",
    security: "Security",
    "data-loss": "Data loss",
    concurrency: "Concurrency",
  } satisfies Readonly<Record<Kind, string>>,
  levels: {
    high: "high",
    medium: "medium",
    low: "low",
  } satisfies Readonly<Record<Level, string>>,
  places: {
    lines: (from: number, to: number): string =>
      from === to ? `line ${from}` : `lines ${from}-${to}`,
    noLink: "no link",
  },
  failures: FAILURES,
  onlyRead,
  stops: (by: Stop, limits: RunLimits): string => {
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
  },
};

export type Words = typeof ENGLISH;

/** A second language is a second table. */
export const WORDS: Readonly<Record<Language, Words>> = { en: ENGLISH };
