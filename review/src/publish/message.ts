import { setTimeout as wait } from "node:timers/promises";
import { SafeText, type Part } from "../finding/clean/safe.ts";
import type { Comment, Messages } from "../host/code-host.ts";
import { patiently, type HostAnswer, type Patience } from "../host/request.ts";
import { BEGIN } from "./memory/record-line.ts";

/** By this we know our message again. Nobody sees it on the page. */
const MARK = "<!-- vizzori: review -->";

/** And by this a comment that tells of something new. Each has a name of its own. */
export const newsMark = (name: string): string =>
  `<!-- vizzori: news ${name} -->`;
const NEWS = /^<!-- vizzori: news (\w+) -->$/;
export const isNews = (line: string): boolean => NEWS.test(line);

const MAX_PAGES = 100;

/** GitHub takes 65,536 characters. The rest is for what a host counts in another way than we do. */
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
  /** Later ones, by mistake: of two reviews at once, or one that the host carried out too late. */
  readonly others: readonly number[];
  /** The names of our comments that tell of something new. */
  readonly news: readonly string[];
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
  const isMark = (line: string): boolean => line === MARK;
  const all = await allOfOurs(
    messages,
    (line) => isMark(line) || isNews(line),
    signal,
  );
  if (!all.ok) return all;
  const { comments, isAll } = all.value;
  const [ours, ...others] = comments.filter(({ body }) =>
    linesOf(body).some(isMark),
  );
  if (ours === undefined)
    // It may be further on. To write another one would make two.
    return isAll ? { ok: true, value: undefined } : TOO_MANY;
  // The last one: whoever added something above ours added no better one.
  const record = linesOf(ours.body).findLast((line) => line.startsWith(BEGIN));
  return {
    ok: true,
    value: {
      id: ours.id,
      record: record ?? "",
      others: others.map(({ id }) => id),
      news: comments.flatMap(({ body }) =>
        linesOf(body).flatMap((line) => NEWS.exec(line)?.[1] ?? []),
      ),
    },
  };
}

export const TOO_MANY = {
  ok: false,
  reason: "refused",
  detail: "too many comments",
} as const;

export interface Ours {
  /** The oldest first. */
  readonly comments: readonly Comment[];
  /** There are none further on. */
  readonly isAll: boolean;
}

/** The comments of this account that have such a line. */
export async function allOfOurs(
  messages: Messages,
  isMark: (line: string) => boolean,
  signal: AbortSignal,
): Promise<HostAnswer<Ours>> {
  const account = await messages.account(signal);
  if (!account.ok) return account;
  const ours: Comment[] = [];
  for (let number = 1; number <= MAX_PAGES; number++) {
    const page = await messages.page(number, signal);
    if (!page.ok) return page;
    const { comments, more } = page.value;
    ours.push(
      ...comments.filter(
        ({ author, body }) =>
          author === account.value && linesOf(body).some(isMark),
      ),
    );
    if (!more) return { ok: true, value: { comments: ours, isAll: true } };
  }
  return { ok: true, value: { comments: ours, isAll: false } };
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

  const after = await findWritten(messages, patience);
  // Ours is written, whatever became of the second look.
  const first = after.ok ? after.value : undefined;
  if (first !== undefined && first.others.length > 0) {
    // Nobody would ever change them again, and they would say something old for good.
    const pointer = lineOf(pointTo(messages.linkTo(first.id)));
    for (const other of first.others) {
      const changed = await patiently(
        () => messages.change(other, pointer, signal),
        patience,
      );
      if (!changed.ok) return changed;
    }
  }
  return first !== undefined &&
    (first.id !== id || first.record !== message.record)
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

/** Before each look. A host may need a moment until its list has what it took. */
const PAUSES_MS = [0, 1_000, 3_000];

/** Nothing when none comes from our account, although one was written. */
async function findWritten(
  messages: Messages,
  patience: Patience,
): Promise<HostAnswer<Found | undefined>> {
  for (const pause of PAUSES_MS) {
    await wait(pause, undefined, { signal: patience.signal }).catch(() => {
      // Only a stop ends the pause early, and the next request says so.
    });
    const found = await findMessage(messages, patience);
    if (!found.ok || found.value !== undefined) return found;
  }
  return { ok: true, value: undefined };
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
    (sum, part) => sum + BETWEEN + ("ours" in part ? part.ours.length : MARKS),
    0,
  );
  return SafeText.composing(all, { most: MAX_LENGTH - taken, width: WIDTH });
}

/** The empty line between a part and the next. */
const BETWEEN = 2;
/** What the marks around one quotation take, at most. */
const MARKS = 40;
