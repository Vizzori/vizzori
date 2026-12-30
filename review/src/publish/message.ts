import { SafeText, type Part } from "../finding/clean/safe.ts";
import type { Messages } from "../host/code-host.ts";
import { patiently, type HostAnswer, type Patience } from "../host/request.ts";
import { BEGIN } from "./memory/record-line.ts";

/** By this we know our message again. Nobody sees it on the page. */
const MARK = "<!-- vizzori: review -->";

const MAX_PAGES = 100;

/** GitHub takes 65,536 characters. The rest is for the marks around quotations, and for broken lines. */
const MAX_LENGTH = 62_000;

/** About as much as fits into a line on the page of a pull request. */
const WIDTH = 90;

export interface Message {
  /** What people read, from the top to the bottom. */
  readonly parts: readonly Part[];
  /** What the message remembers, as a line of its own. */
  readonly record: string;
}

export interface Found {
  readonly id: number;
  /** The line where our record is, if nobody touched it. */
  readonly record: string;
}

/**
 * Our message in the pull request, if there is one. Anybody can write our mark into a comment, so it
 * counts only in one that was written by the account of this key.
 */
export function findMessage(
  messages: Messages,
  patience: Patience,
): Promise<HostAnswer<Found | undefined>> {
  return patiently(() => lookFor(messages, patience.signal), patience);
}

async function lookFor(
  messages: Messages,
  signal: AbortSignal,
): Promise<HostAnswer<Found | undefined>> {
  const account = await messages.account(signal);
  if (!account.ok) return account;
  for (let number = 1; number <= MAX_PAGES; number++) {
    const page = await messages.page(number, signal);
    if (!page.ok) return page;
    const { comments, more } = page.value;
    const ours = comments.find(
      ({ author, body }) =>
        author === account.value && linesOf(body).includes(MARK),
    );
    if (ours !== undefined) {
      // The last one: whoever added something above ours added no better one.
      const record = linesOf(ours.body).findLast((line) =>
        line.startsWith(BEGIN),
      );
      return { ok: true, value: { id: ours.id, record: record ?? "" } };
    }
    if (!more) return { ok: true, value: undefined };
  }
  // It may be further on. To write another one would make two.
  return { ok: false, reason: "refused", detail: "too many comments" };
}

/**
 * Writes the one message, over the one before if there is one. Returns a link to it.
 *
 * When no answer comes, the message may be there all the same. So each attempt looks first.
 */
export async function writeMessage(
  messages: Messages,
  message: Message,
  patience: Patience,
): Promise<HostAnswer<string>> {
  const { signal } = patience;
  const text = textOf(message);
  const written = await patiently(async () => {
    const found = await lookFor(messages, signal);
    if (!found.ok) return found;
    return found.value === undefined
      ? messages.write(text, signal)
      : messages.change(found.value.id, text, signal);
  }, patience);
  return written.ok
    ? { ok: true, value: messages.linkTo(written.value) }
    : written;
}

const linesOf = (body: string): readonly string[] => body.split(/\r?\n/);

/** What a program needs stands at the end: a mail about the message shows its beginning. */
function textOf({ parts, record }: Message): SafeText {
  const all: readonly Part[] = [...parts, { ours: `${record}\n${MARK}` }];
  const taken = all.reduce(
    (sum, part) => sum + ("ours" in part ? part.ours.length : MARKS),
    0,
  );
  return SafeText.composing(all, { most: MAX_LENGTH - taken, width: WIDTH });
}

/** What the marks around one quotation take, with the lines between it and the next. */
const MARKS = 40;
