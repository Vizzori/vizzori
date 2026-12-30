import type { WriteAccess } from "../../../host/address.ts";
import type { Patience } from "../../../host/request.ts";
import { findMessage, writeMessage } from "../../../publish/message.ts";
import { tellOf } from "../../../publish/news.ts";
import type { Answer } from "../../answer.ts";
import { indent } from "../../finding-text.ts";
import { whyNot } from "../why-not.ts";
import { join, type ToSay } from "./join.ts";
import type { Words } from "./words.ts";

/** Other reviews of the same pull request may write as well. Nobody pushes this often in a minute. */
const MOST_TRIES = 5;

/**
 * Brings what came out into the one message, on top of what it says already. When another review
 * changes it at the same time, this begins again with what that one left.
 */
export async function putMessage(
  toSay: ToSay,
  access: WriteAccess,
  patience: Patience,
  words: Words,
): Promise<Answer> {
  const { messages, accountGiven } = access;
  for (let tries = 0; tries < MOST_TRIES; tries++) {
    const before = await findMessage(messages, patience);
    if (!before.ok) return notWritten(whyNot(before));
    const { value: seen } = before;
    const next = await join(toSay, seen, access, words);
    if (next === undefined)
      return notWritten(
        "it already holds the result of a review that began later.",
      );
    const { message, notices, toTell } = next;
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
    // When this fails, the message still says that nobody was told, and the next one makes up for it.
    const told =
      toTell === undefined
        ? undefined
        : await tellOf(
            { name: toTell.name, line: toTell.line(link) },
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
          ? [
              `The comment that leads to the message is not as it should be: ${whyNot(told)}`,
            ]
          : []),
      ]
        .map((notice) => `${notice}\n`)
        .join(""),
    };
  }
  return notWritten("other reviews change it all the time.");
}

export const notWritten = (problem: string): Answer => ({
  code: 1,
  err: `The message was not written: ${indent(problem).trimStart()}\n`,
});
