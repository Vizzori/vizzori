import {
  LABEL,
  LANGUAGE,
  type Language,
} from "../../collect/settings/repository/wishes.ts";
import type { CommitSha } from "../../git/commit.ts";
import { ACCOUNT, COMMIT } from "../../host/code-host.ts";
import { NAME } from "../../reviewer/fields.ts";
import {
  anyOf,
  atLeast,
  listOf,
  maybe,
  oneOf,
  TEXT,
  WHOLE_NUMBER,
  type Check,
  type Shape,
} from "../../shape/shape.ts";

/**
 * What a message is made of: the record of a review, or the reason why there is none. The settings of
 * the repository come along, because the part that writes does not read them.
 */
export type MessageSource = FromSettings &
  (
    | { readonly kind: "record"; readonly file: string }
    | (AboutCommit & {
        readonly kind: "reason";
        readonly reason: string;
      })
    /** Somebody asked for no review, with this label. */
    | (AboutCommit & {
        readonly kind: "skipped";
        readonly label: string;
        /** Who set it, when the host says so. */
        readonly account: string | undefined;
      })
  );

export interface FromSettings {
  /** English, when they were not read. */
  readonly language: Language | undefined;
  /** What is wrong with the newest settings, when older ones were used. */
  readonly mistake: string | undefined;
  /** The names of all of them, also of those that are off. */
  readonly reviewers: readonly string[] | undefined;
  /** The names of those that are off. */
  readonly off: readonly string[] | undefined;
}

export const NO_SETTINGS: FromSettings = {
  language: undefined,
  mistake: undefined,
  reviewers: undefined,
  off: undefined,
};

interface AboutCommit {
  readonly commit: CommitSha;
  /** The commit with the settings, when they were read. */
  readonly settings: CommitSha | undefined;
  /** When that review began, in milliseconds. An older one takes no place of a newer one. */
  readonly beganAt: number | undefined;
}

/**
 * What a review leaves before it has a result: the commit it is about. If nothing else comes after
 * it, the review broke, and nobody else can say so.
 */
export interface Began {
  readonly kind: "began";
  readonly commit: CommitSha;
  readonly beganAt: number;
}

/** What everybody may hear of it. The person who started the review hears the rest. */
export const BROKE = "something broke on the way.";

/** What it leaves when the message shall stay as it is. */
export interface Silent {
  readonly kind: "silent";
}

/** It comes from another process. */
const FROM_SETTINGS: Shape<FromSettings> = {
  language: maybe(LANGUAGE),
  mistake: maybe(TEXT),
  reviewers: maybe(listOf(NAME)),
  off: maybe(listOf(NAME)),
};
const ABOUT_COMMIT: Shape<AboutCommit> = {
  commit: COMMIT,
  settings: maybe(COMMIT),
  beganAt: maybe(WHOLE_NUMBER),
};

export const MESSAGE_SOURCE: Check<MessageSource> = anyOf(
  atLeast({ ...FROM_SETTINGS, kind: oneOf(["record"]), file: TEXT }),
  atLeast({
    ...FROM_SETTINGS,
    ...ABOUT_COMMIT,
    kind: oneOf(["reason"]),
    reason: TEXT,
  }),
  atLeast({
    ...FROM_SETTINGS,
    ...ABOUT_COMMIT,
    kind: oneOf(["skipped"]),
    label: LABEL,
    account: maybe(ACCOUNT),
  }),
);

export const BEGAN: Check<Began> = atLeast({
  kind: oneOf(["began"]),
  commit: COMMIT,
  beganAt: WHOLE_NUMBER,
});

/** The options of `vizzori review publish` that say the same. */
export function optionsFor(source: MessageSource): readonly string[] {
  const { language, mistake, reviewers, off = [] } = source;
  return [
    ...aboutWhat(source),
    ...(language === undefined ? [] : [`--language=${language}`]),
    ...(mistake === undefined ? [] : [`--settings-problem=${mistake}`]),
    ...(reviewers === undefined ? [] : [`--reviewers=${reviewers.join(",")}`]),
    ...(off.length === 0 ? [] : [`--reviewers-off=${off.join(",")}`]),
  ];
}

function aboutWhat(source: MessageSource): readonly string[] {
  if (source.kind === "record") return [`--record=${source.file}`];
  const { commit, settings, beganAt } = source;
  const more = [
    ...(settings === undefined ? [] : [`--settings=${settings}`]),
    ...(beganAt === undefined ? [] : [`--began-at=${beganAt}`]),
  ];
  if (source.kind === "skipped")
    return [
      `--commit=${commit}`,
      `--skipped-by=${source.label}`,
      ...(source.account === undefined
        ? []
        : [`--label-set-by=${source.account}`]),
      ...more,
    ];
  return [`--commit=${commit}`, `--reason=${source.reason}`, ...more];
}
