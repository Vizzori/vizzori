import type { KeyMask } from "../finding/clean/keys.ts";
import { showInvisible } from "../finding/untrusted.ts";
import {
  askModel,
  tokensOf,
  type ModelConnection,
  type Reply,
} from "../model/ask.ts";
import type { Limit, RunMeter } from "../model/meter.ts";
import {
  failed,
  type Message,
  type ModelFailure,
  type Question,
} from "../model/question.ts";
import {
  costOf,
  dearestInput,
  NO_TOKENS,
  sumOf,
  tokensIn,
} from "../model/prices.ts";
import type { Stopped, WhyNot } from "../record/record.ts";
import type { AnswerForm } from "./answer-form.ts";
import { runTools } from "./tools/run-tools.ts";
import type { Tool, ToolAnswer } from "./tools/tool.ts";

/** What an agent is asked to do, with what, and in what form it answers. */
export interface Task<T> extends Omit<
  Question,
  "messages" | "tools" | "answerSchema"
> {
  /** All but the last may begin other conversations as well. The provider then reads them once. */
  readonly texts: readonly string[];
  readonly tools: readonly Tool[];
  readonly form: AnswerForm<T>;
  readonly mask: KeyMask;
  readonly reading?: ReadingLimit;
}

/** How long an agent may go on reading. */
export interface ReadingLimit {
  /**
   * The limit that ends it, if one does. Asked with what it would cost to show what was read, and to hear
   * the end after that.
   */
  readonly endedBy: (microDollars: number) => Limit | undefined;
  /** What the agent hears from then on. */
  readonly refusal: ToolAnswer;
}

/** In characters, all tools of one turn together. One of them never gives as much. */
const MAX_TOGETHER = 180_000;

const TOO_MUCH: ToolAnswer = {
  ok: false,
  text: "This is too much together with the other answers of this turn, so it is not shown. Call this tool again, with fewer others at once.",
};

/** What an answer needs in most cases, thinking included. */
const TOKENS_TO_END = 8_000;

/**
 * So often a model is told that nothing more comes. When it then calls a tool once more, the conversation
 * ends. We do not send `tool_choice` to forbid it: a gateway may drop a field it does not know, so this has
 * to hold without it, and with it the provider would read the whole conversation anew, at the full price.
 */
const TOLD_AT_MOST = 2;

export type ConversationEnd<T> =
  | { readonly kind: "answered"; readonly model: string; readonly value: T }
  | Stopped
  | ModelFailure;

/**
 * Asks, runs the tools the model calls, and asks again, until it answers without calling one.
 *
 * All that belongs to the conversation is made here and gone at its end, so reviews that run at the
 * same time share nothing. The text and what the tools read may come from a stranger, so invisible
 * characters are marked on the way to the model, and a key that somebody let through is hidden here.
 * A tool that breaks is an exception: the model must not hear of it as if the code were like that.
 */
export async function converse<T>(
  connection: ModelConnection,
  { texts, form, mask, reading, ...task }: Task<T>,
  meter: RunMeter,
): Promise<ConversationEnd<T>> {
  const show = (text: string): string => showInvisible(mask.hideNamed(text));
  const messages: Message[] = [{ kind: "task", texts: texts.map(show) }];
  let unreadable = 0;
  let toldItIsOver = 0;
  let readingEndedBy: Limit | undefined;
  for (;;) {
    const question = { ...task, answerSchema: form.schema, messages };
    const reply = await askModel(connection, question, meter);
    if (reply.kind === "answered" && reply.answer.toolCalls.length > 0) {
      // The limit ended it, and not an answer that cannot be read: a higher one may help.
      if (readingEndedBy !== undefined && toldItIsOver >= TOLD_AT_MOST)
        return { kind: "stopped", by: readingEndedBy, onlyRead: true };
      const { answer } = reply;
      messages.push({ kind: "answer", answer });
      const soFar = tokensOf(question);
      const refusal = (added: string): ToolAnswer | undefined => {
        if (added.length > MAX_TOGETHER) return TOO_MUCH;
        const tokens = soFar + tokensIn(added);
        const over = reading?.endedBy(costToGoOn(connection, task, tokens));
        return reading === undefined || over === undefined
          ? undefined
          : { ...reading.refusal, over };
      };
      const ran = await runTools(
        task.tools,
        answer.toolCalls,
        { show, refusal },
        meter.signal,
      );
      if (ran === "stopped")
        return { kind: "stopped", by: meter.stop() ?? "cancelled" };
      if (ran.over !== undefined) {
        toldItIsOver += 1;
        readingEndedBy ??= ran.over;
      }
      messages.push({ kind: "tool results", results: ran.results });
      continue;
    }
    if (
      reply.kind === "stopped" &&
      reply.by !== "cancelled" &&
      readingEndedBy !== undefined &&
      unreadable === 0
    )
      return { ...reply, onlyRead: true };
    const read = readWith(form, reply);
    if (!read.again) return read.end;
    // The same question again. What could not be read does not become a part of the conversation.
    unreadable += 1;
    if (unreadable >= Math.min(read.most, connection.paidAttempts))
      return read.end;
  }
}

/** The next answer, and one more, in case the agent wants to read on and hears that it may not. */
function costToGoOn(
  { models }: ModelConnection,
  { model, maxTokens }: Pick<Question, "model" | "maxTokens">,
  tokens: number,
): number {
  const price = models.priceOf(model);
  if (price === undefined) return Infinity;
  const first = dearestInput(price, tokens);
  // The second one reads from the cache what the first one wrote. When that is free, there may be no cache.
  const second =
    price.cacheRead > 0 ? { ...NO_TOKENS, cacheRead: tokens } : first;
  const said = { ...NO_TOKENS, output: 2 * Math.min(maxTokens, TOKENS_TO_END) };
  return costOf(price, sumOf([first, second, said]));
}

/** The end, or one after which the question is worth asking again, so many times at most. */
function readWith<T>(
  form: AnswerForm<T>,
  reply: Reply,
):
  | { readonly again: false; readonly end: ConversationEnd<T> }
  | {
      readonly again: true;
      readonly end: ConversationEnd<T>;
      readonly most: number;
    } {
  if (reply.kind !== "answered")
    return reply.kind === "failed" && reply.reason === "answer unreadable"
      ? { again: true, end: reply, most: Infinity }
      : { again: false, end: reply };
  const { model, text } = reply.answer;
  const read = form.read(text);
  return read.ok
    ? { again: false, end: { kind: "answered", model, value: read.value } }
    : {
        again: true,
        end: failed("answer unreadable", read.problem),
        most: read.onceMore === true ? 2 : Infinity,
      };
}

/** What an exception in the middle of a run means for its record. */
export function whatBroke(error: unknown, meter: RunMeter): WhyNot {
  // The end of the run stops git in the middle, too. That is no failure of git.
  if (meter.signal.aborted)
    return { kind: "stopped", by: meter.stop() ?? "cancelled" };
  // Whatever broke, the money is spent and the record has to say so.
  const detail = error instanceof Error ? error.message : String(error);
  return { kind: "failed", reason: "something broke", detail };
}
