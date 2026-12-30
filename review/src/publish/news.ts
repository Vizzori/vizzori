import { createHash } from "node:crypto";
import type { Messages } from "../host/code-host.ts";
import { patiently, type HostAnswer, type Patience } from "../host/request.ts";
import { allOfOurs, lineOf } from "./message.ts";

/** What people shall hear of. */
export interface Notice {
  /** In our words. It leads to the message. */
  readonly line: string;
  /** Another one for each thing to tell, and the same one when the same is told again. */
  readonly about: string;
}

const isMark = (line: string): boolean =>
  /^<!-- vizzori: news \w+ -->$/.test(line);

/**
 * A host tells nobody when a message changes. So what people wait for, or must not miss, gets a
 * comment of its own. It takes the place of the one before: more than one would only be in the way.
 */
export async function tellOf(
  { line, about }: Notice,
  messages: Messages,
  patience: Patience,
): Promise<HostAnswer<unknown>> {
  const name = createHash("sha256").update(about).digest("hex").slice(0, 16);
  // By this it is known again when no answer comes, although it was written.
  const mark = `<!-- vizzori: news ${name} -->`;
  const { signal } = patience;
  const written = await patiently<unknown>(async () => {
    const there = await allOfOurs(messages, (one) => one === mark, signal);
    if (!there.ok || there.value.length > 0) return there;
    return messages.write(lineOf(`${line}\n${mark}`), signal);
  }, patience);
  if (!written.ok) return written;

  const all = await patiently(
    () => allOfOurs(messages, isMark, signal),
    patience,
  );
  if (!all.ok) return all;
  // The last one stays and not ours: of two reviews at once, each would delete the other's.
  for (const { id } of all.value.slice(0, -1)) {
    const gone = await patiently(() => messages.remove(id, signal), patience);
    if (!gone.ok) return gone;
  }
  return written;
}
