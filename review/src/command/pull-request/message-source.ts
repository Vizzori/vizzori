import type { CommitSha } from "../../git/commit.ts";
import { COMMIT } from "../../host/code-host.ts";
import {
  anyOf,
  atLeast,
  maybe,
  oneOf,
  TEXT,
  WHOLE_NUMBER,
  type Check,
} from "../../shape/shape.ts";

/** What a message is made of: the record of a review, or the reason why there is none. */
export type MessageSource =
  | { readonly kind: "record"; readonly file: string }
  | {
      readonly kind: "reason";
      readonly commit: CommitSha;
      /** The commit with the settings, when they were read. */
      readonly settings: CommitSha | undefined;
      readonly reason: string;
      /** When that review began, in milliseconds. An older one takes no place of a newer one. */
      readonly beganAt: number | undefined;
    };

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
export const MESSAGE_SOURCE: Check<MessageSource> = anyOf(
  atLeast({ kind: oneOf(["record"]), file: TEXT }),
  atLeast({
    kind: oneOf(["reason"]),
    commit: COMMIT,
    settings: maybe(COMMIT),
    reason: TEXT,
    beganAt: maybe(WHOLE_NUMBER),
  }),
);

export const BEGAN: Check<Began> = atLeast({
  kind: oneOf(["began"]),
  commit: COMMIT,
  beganAt: WHOLE_NUMBER,
});

/** The options of `vizzori review publish` that say the same. */
export function optionsFor(source: MessageSource): readonly string[] {
  if (source.kind === "record") return [`--record=${source.file}`];
  const { commit, settings, reason, beganAt } = source;
  return [
    `--commit=${commit}`,
    `--reason=${reason}`,
    ...(settings === undefined ? [] : [`--settings=${settings}`]),
    ...(beganAt === undefined ? [] : [`--began-at=${beganAt}`]),
  ];
}
