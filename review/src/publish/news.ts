import { createHash } from "node:crypto";
import type { Messages } from "../host/code-host.ts";
import { patiently, type HostAnswer, type Patience } from "../host/request.ts";
import type { Identified } from "./check.ts";
import { firstOfOurs, lineOf } from "./message.ts";

/**
 * A host tells nobody when a message changes. So something new and serious gets a comment of its own,
 * which is one line and leads to the message.
 */
export async function tellOf(
  findings: readonly Identified[],
  line: string,
  messages: Messages,
  patience: Patience,
): Promise<HostAnswer<unknown>> {
  const all = findings.map(({ identity }) => identity).join(" ");
  const name = createHash("sha256").update(all).digest("hex").slice(0, 16);
  // By this it is known again when no answer comes, although it was written.
  const mark = `<!-- vizzori: news ${name} -->`;
  const { signal } = patience;
  return patiently<unknown>(async () => {
    const there = await firstOfOurs(messages, mark, signal);
    if (!there.ok || there.value !== undefined) return there;
    return messages.write(lineOf(`${line}\n${mark}`), signal);
  }, patience);
}
