import type { CommitSha } from "../../git/commit.ts";
import { COMMIT } from "../../host/code-host.ts";
import {
  anyOf,
  atLeast,
  maybe,
  oneOf,
  TEXT,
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
    };

/** It comes from another process. */
export const MESSAGE_SOURCE: Check<MessageSource> = anyOf(
  atLeast({ kind: oneOf(["record"]), file: TEXT }),
  atLeast({
    kind: oneOf(["reason"]),
    commit: COMMIT,
    settings: maybe(COMMIT),
    reason: TEXT,
  }),
);

/** The options of `vizzori review publish` that say the same. */
export function optionsFor(source: MessageSource): readonly string[] {
  if (source.kind === "record") return [`--record=${source.file}`];
  const { commit, settings, reason } = source;
  return [
    `--commit=${commit}`,
    `--reason=${reason}`,
    ...(settings === undefined ? [] : [`--settings=${settings}`]),
  ];
}
