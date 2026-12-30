import type { KeyMask } from "../finding/clean/keys.ts";
import { showInvisible } from "../finding/untrusted.ts";
import { askModel, type ModelConnection, type Reply } from "../model/ask.ts";
import type { RunMeter, Stop } from "../model/meter.ts";
import {
  failed,
  type Message,
  type ModelFailure,
  type Question,
  type ToolCall,
  type ToolResult,
} from "../model/question.ts";
import type { WhyNot } from "../record/record.ts";
import type { AnswerForm } from "./answer-form.ts";
import type { Tool } from "./tools/tool.ts";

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
}

export type ConversationEnd<T> =
  | { readonly kind: "answered"; readonly model: string; readonly value: T }
  | { readonly kind: "stopped"; readonly by: Stop }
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
  { texts, form, mask, ...task }: Task<T>,
  meter: RunMeter,
): Promise<ConversationEnd<T>> {
  const show = (text: string): string => showInvisible(mask.hideNamed(text));
  const messages: Message[] = [{ kind: "task", texts: texts.map(show) }];
  let unreadable = 0;
  for (;;) {
    const question = { ...task, answerSchema: form.schema, messages };
    const reply = await askModel(connection, question, meter);
    if (reply.kind === "answered" && reply.answer.toolCalls.length > 0) {
      const { answer } = reply;
      const results = await runTools(
        task.tools,
        answer.toolCalls,
        meter.signal,
      );
      if (results === "stopped")
        return { kind: "stopped", by: meter.stop() ?? "cancelled" };
      messages.push(
        { kind: "answer", answer },
        {
          kind: "tool results",
          results: results.map((one) => ({ ...one, text: show(one.text) })),
        },
      );
      continue;
    }
    const read = readWith(form, reply);
    if (!read.again) return read.end;
    // The same question again. What could not be read does not become a part of the conversation.
    unreadable += 1;
    if (unreadable >= Math.min(read.most, connection.paidAttempts))
      return read.end;
  }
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

/** So many tools work at the same time. Each may be a process of git. */
const AT_ONCE = 4;

async function runTools(
  tools: readonly Tool[],
  calls: readonly ToolCall[],
  signal: AbortSignal,
): Promise<readonly ToolResult[] | "stopped"> {
  const results: ToolResult[] = [];
  try {
    for (let from = 0; from < calls.length; from += AT_ONCE) {
      const together = calls.slice(from, from + AT_ONCE);
      results.push(
        ...(await Promise.all(
          together.map((call) => runTool(tools, call, signal)),
        )),
      );
    }
    return results;
  } catch (error) {
    if (signal.aborted) return "stopped";
    throw error;
  }
}

async function runTool(
  tools: readonly Tool[],
  { id, name, input }: ToolCall,
  signal: AbortSignal,
): Promise<ToolResult> {
  const tool = tools.find((one) => one.name === name);
  if (tool === undefined) {
    const known = tools.map((one) => one.name).join(", ");
    return {
      callId: id,
      ok: false,
      text: `There is no tool ${name}. There are: ${known}.`,
    };
  }
  const { ok, text } = await tool.run(input, signal);
  return { callId: id, ok, text };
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
