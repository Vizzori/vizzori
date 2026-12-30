import type { WriteAccess } from "../../../host/address.ts";
import type { Patience } from "../../../host/request.ts";
import {
  findMessage,
  writeMessage,
  type Found,
} from "../../../publish/message.ts";
import {
  readRecordLine,
  signerFor,
  writeRecordLine,
  type Sign,
} from "../../../publish/memory/record-line.ts";
import {
  compareWithShown,
  NOTHING_SHOWN,
  type News,
  type Result,
} from "../../../publish/memory/shown.ts";
import { tellOf } from "../../../publish/news.ts";
import type { Answer } from "../../answer.ts";
import { indent } from "../../finding-text.ts";
import { whyNot } from "../why-not.ts";
import { bodyOf, type Telling } from "./body.ts";
import type { Words } from "./words.ts";

/** What came out, before anybody looked at what the message says already. */
export interface Outcome extends Pick<
  Telling,
  "reviewer" | "settings" | "about"
> {
  readonly result: Result;
  /** In milliseconds. Not known when there is no record of the review. */
  readonly beganAt: number | undefined;
  /** So many findings did not pass the last check. */
  readonly withheld: number;
}

type ToSay = Outcome & Pick<Telling, "ownCheck" | "mistake">;

/** Other reviews of the same pull request may write as well. Nobody pushes this often in a minute. */
const MOST_TRIES = 5;

/**
 * Brings what came out into the one message, on top of what it says already. When another review
 * changes it at the same time, this begins again with what that one left.
 */
export async function putMessage(
  toSay: ToSay,
  { place, key, signs, messages, accountGiven }: WriteAccess,
  patience: Patience,
  words: Words,
): Promise<Answer> {
  // The key of the host signed before there was one for it.
  const signers = [signs, key].map((one) => signerFor(one, place));
  for (let tries = 0; tries < MOST_TRIES; tries++) {
    const before = await findMessage(messages, patience);
    if (!before.ok) return notWritten(whyNot(before));
    const { value: seen } = before;
    const next = join(toSay, seen, {
      signs: signerFor(signs, place),
      signers,
      words,
    });
    if (next === undefined)
      return notWritten(
        "it already holds the result of a review that began later.",
      );
    const { message, news, notices } = next;
    const written = await writeMessage(
      messages,
      { seen, message, pointTo: words.pointTo },
      patience,
    );
    if (!written.ok) return notWritten(whyNot(written));
    if (written.value.kind === "changed meanwhile") continue;
    const { link, found } = written.value;
    // The next review would not find it either, and write another one.
    if (!found && accountGiven)
      return {
        code: 1,
        err: `Message: ${link}\nIt was written by another account than VIZZORI_HOST_ACCOUNT_ID names. Give the number of the right one, or every review writes a new message.\n`,
      };
    const serious = next.remembers ? seriousIn(news) : [];
    const told =
      serious.length === 0
        ? undefined
        : await tellOf(
            serious,
            words.newAndSerious(serious.length, link),
            messages,
            patience,
          );
    return {
      // It passed the same check once before, so something is wrong with us.
      code: toSay.withheld === 0 && told?.ok !== false ? 0 : 1,
      out: `Message: ${link}\n`,
      err: [
        ...notices,
        ...(told?.ok === false
          ? [`The comment about a new finding was not written: ${whyNot(told)}`]
          : []),
      ]
        .map((notice) => `${notice}\n`)
        .join(""),
    };
  }
  return notWritten("other reviews change it all the time.");
}

/** Only these are worth a mail to everybody. */
const seriousIn = ({ fresh }: News): News["fresh"] =>
  fresh.filter(({ finding }) => finding.severity !== "low");

/** Nothing when the message must stay as it is. */
function join(
  { result, beganAt, withheld, ...telling }: ToSay,
  seen: Found | undefined,
  {
    signs,
    signers,
    words,
  }: {
    /** The first one signs, and each of them is believed. */
    readonly signers: readonly Sign[];
    readonly signs: Sign;
    readonly words: Words;
  },
):
  | {
      readonly message: Parameters<typeof writeMessage>[1]["message"];
      readonly news: News;
      readonly notices: readonly string[];
      /** There was a message, and what it showed is known. So what is new is new to people, too. */
      readonly remembers: boolean;
    }
  | undefined {
  const known =
    seen === undefined
      ? NOTHING_SHOWN
      : signers
          .map((sign) => readRecordLine(seen.record, sign))
          .find((read) => read !== undefined);
  const isLost = known === undefined || known === "of another version";
  const memory = isLost ? NOTHING_SHOWN : known;
  if (beganAt !== undefined && beganAt < memory.beganAt) return undefined;
  const { news, shown } = compareWithShown(memory.shown, result);
  const { line: record, forgotten } = writeRecordLine(
    { beganAt: beganAt ?? memory.beganAt, shown },
    signs,
  );
  const notices = [
    ...(known === undefined ? [words.notRemembered] : []),
    ...(known === "of another version" ? [words.otherVersion] : []),
    ...(forgotten === 0 ? [] : [words.forgotten(forgotten)]),
    ...(withheld === 0 ? [] : [words.withheld(withheld)]),
  ];
  const parts = bodyOf(
    { ...telling, commit: result.commit, news, notices },
    words,
  );
  return {
    message: { parts, record },
    news,
    notices,
    remembers: seen !== undefined && !isLost,
  };
}

export const notWritten = (problem: string): Answer => ({
  code: 1,
  err: `The message was not written: ${indent(problem).trimStart()}\n`,
});
