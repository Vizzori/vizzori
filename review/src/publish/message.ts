import { SafeText, type Part } from "../finding/clean/safe.ts";
import type { Comment, Messages } from "../host/code-host.ts";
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
  const ours = await firstOfOurs(messages, MARK, signal);
  if (!ours.ok || ours.value === undefined)
    return ours.ok ? { ok: true, value: undefined } : ours;
  // The last one: whoever added something above ours added no better one.
  const record = linesOf(ours.value.body).findLast((line) =>
    line.startsWith(BEGIN),
  );
  return { ok: true, value: { id: ours.value.id, record: record ?? "" } };
}

/** The oldest comment of this account that has this line. */
export async function firstOfOurs(
  messages: Messages,
  mark: string,
  signal: AbortSignal,
): Promise<HostAnswer<Comment | undefined>> {
  const account = await messages.account(signal);
  if (!account.ok) return account;
  for (let number = 1; number <= MAX_PAGES; number++) {
    const page = await messages.page(number, signal);
    if (!page.ok) return page;
    const { comments, more } = page.value;
    const ours = comments.find(
      ({ author, body }) =>
        author === account.value && linesOf(body).includes(mark),
    );
    if (ours !== undefined || !more) return { ok: true, value: ours };
  }
  // It may be further on. To write another one would make two.
  return { ok: false, reason: "refused", detail: "too many comments" };
}

export type Written =
  | {
      readonly kind: "written";
      readonly link: string;
      /** By the account whose messages are ours. */
      readonly found: boolean;
    }
  /** By another review. What we wanted to write knows nothing of what that one found. */
  | { readonly kind: "changed meanwhile" };

export interface Change {
  /** What was there when the message was made. */
  readonly seen: Found | undefined;
  readonly message: Message;
  /** What stands in a second message that two reviews at once have made. */
  readonly pointTo: (link: string) => string;
}

/**
 * Writes the one message, over the one before if there is one.
 *
 * When no answer comes, the message may be there all the same. So each attempt looks first. And no
 * host can be told "only if nobody changed it", so it looks once more when it has written.
 */
export async function writeMessage(
  messages: Messages,
  { seen, message, pointTo }: Change,
  patience: Patience,
): Promise<HostAnswer<Written>> {
  const { signal } = patience;
  const text = textOf(message);
  const known = [seen?.record, message.record];
  const written = await patiently<number | undefined>(async () => {
    const found = await lookFor(messages, signal);
    if (!found.ok) return found;
    const { value: before } = found;
    if (before === undefined) return messages.write(text, signal);
    return known.includes(before.record)
      ? messages.change(before.id, text, signal)
      : { ok: true, value: undefined };
  }, patience);
  if (!written.ok) return written;
  const { value: id } = written;
  if (id === undefined) return MEANWHILE;

  const after = await findMessage(messages, patience);
  // Ours is written, whatever became of the second look.
  const first = after.ok ? after.value : undefined;
  if (first !== undefined && first.id !== id) {
    const link = messages.linkTo(first.id);
    const pointer = lineOf(pointTo(link));
    const changed = await patiently(
      () => messages.change(id, pointer, signal),
      patience,
    );
    return changed.ok ? MEANWHILE : changed;
  }
  return first !== undefined && first.record !== message.record
    ? MEANWHILE
    : {
        ok: true,
        value: {
          kind: "written",
          link: messages.linkTo(id),
          found: !after.ok || first !== undefined,
        },
      };
}

const MEANWHILE = {
  ok: true,
  value: { kind: "changed meanwhile" },
} as const;

/** A text of ours, with nothing in it from anybody else. */
export const lineOf = (ours: string): SafeText =>
  SafeText.composing([{ ours }], { most: MAX_LENGTH, width: WIDTH });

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
