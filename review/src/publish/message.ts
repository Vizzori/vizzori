import { SafeText } from "../finding/safe.ts";
import type { UntrustedText } from "../finding/untrusted.ts";
import type { Messages } from "../host/code-host.ts";
import { patiently, type HostAnswer } from "../host/request.ts";

/** By this we know our message again. Nobody sees it on the page. */
const MARK = "<!-- vizzori: review -->";

const MAX_PAGES = 100;

/** GitHub takes 65,536 characters. */
const MAX_REPORT = 60_000;

export interface Message {
  readonly reviewer: string;
  readonly commit: string;
  /** Such as `the release`. Nothing when none were read. */
  readonly settings: string | undefined;
  readonly report: UntrustedText;
}

/**
 * The number of our message in the pull request, if there is one. Anybody can write our mark into a
 * comment, so it counts only in one that was written with this key.
 */
export function findMessage(
  messages: Messages,
  signal: AbortSignal,
): Promise<HostAnswer<number | undefined>> {
  return patiently(() => lookFor(messages, signal), signal);
}

async function lookFor(
  messages: Messages,
  signal: AbortSignal,
): Promise<HostAnswer<number | undefined>> {
  const account = await messages.account(signal);
  if (!account.ok) return account;
  for (let number = 1; number <= MAX_PAGES; number++) {
    const page = await messages.page(number, signal);
    if (!page.ok) return page;
    const { comments, more } = page.value;
    const ours = comments.find(
      ({ author, body }) => author === account.value && body.startsWith(MARK),
    );
    if (ours !== undefined) return { ok: true, value: ours.id };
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
  signal: AbortSignal,
): Promise<HostAnswer<string>> {
  const text = textOf(message);
  const written = await patiently(async () => {
    const found = await lookFor(messages, signal);
    if (!found.ok) return found;
    return found.value === undefined
      ? messages.write(text, signal)
      : messages.change(found.value, text, signal);
  }, signal);
  return written.ok
    ? { ok: true, value: messages.linkTo(written.value) }
    : written;
}

function textOf({ reviewer, commit, settings, report }: Message): SafeText {
  const heading = [
    "**vizzori**",
    `reviewer \`${reviewer}\``,
    `commit \`${commit}\``,
    ...(settings === undefined ? [] : [`settings of ${settings}`]),
  ].join(" · ");
  const { untrusted } = report;
  const fits =
    untrusted.length <= MAX_REPORT
      ? untrusted
      : `${untrusted.slice(0, MAX_REPORT).toWellFormed()}\n[The rest is in the record.]`;
  return SafeText.quoting({ untrusted: fits }, `${MARK}\n${heading}`);
}
