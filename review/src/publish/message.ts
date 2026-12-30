import { SafeText } from "../finding/clean/safe.ts";
import type { UntrustedText } from "../finding/untrusted.ts";
import type { CommitSha } from "../git/commit.ts";
import type { Messages } from "../host/code-host.ts";
import { patiently, type HostAnswer, type Patience } from "../host/request.ts";
import { linkLine, type Linked } from "./links.ts";

/** By this we know our message again. Nobody sees it on the page. */
const MARK = "<!-- vizzori: review -->";

const MAX_PAGES = 100;

/** GitHub takes 65,536 characters. The rest is for the marks around the quotation. */
const MAX_LENGTH = 64_000;

export interface Message {
  /** Its name in the settings. Nothing when none has begun. */
  readonly reviewer: string | undefined;
  readonly commit: CommitSha;
  /** Where they came from. Nothing when none were read. */
  readonly settings: CommitSha | "the release" | undefined;
  /** Whether the pull request changes what would have caught a mistake in it. */
  readonly changedCheck: boolean;
  /** What the message remembers, as a line of its own. */
  readonly record: string;
  /** In the order in which the report numbers them. */
  readonly linked: readonly Linked[];
  /** Paragraphs. Each may hold words of a model, so each is cleaned for itself. */
  readonly report: readonly (readonly UntrustedText[])[];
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
      ({ author, body }) => author === account.value && body.startsWith(MARK),
    );
    if (ours !== undefined) {
      // Only there: further below somebody else may have written one.
      const [, record = ""] = ours.body.split(/\r?\n/, 2);
      return { ok: true, value: { id: ours.id, record } };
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

/** Outside the quotation stands only what we know ourselves: no word of a model or a stranger. */
function textOf({
  reviewer,
  commit,
  settings,
  changedCheck,
  record,
  linked,
  report,
}: Message): SafeText {
  const heading = [
    "**vizzori**",
    ...(reviewer === undefined ? [] : [`reviewer \`${reviewer}\``]),
    `commit \`${commit}\``,
    ...(settings === undefined ? [] : [`settings of ${whose(settings)}`]),
    ...(changedCheck ? ["**changed the check**"] : []),
  ].join(" · ");
  const links = linkLine(linked);
  const above = [
    MARK,
    record,
    heading,
    ...(links === undefined ? [] : ["", links]),
  ].join("\n");
  return SafeText.quoting(report, { above, most: MAX_LENGTH - above.length });
}

function whose(settings: CommitSha | "the release"): string {
  return settings === "the release" ? settings : `commit \`${settings}\``;
}
