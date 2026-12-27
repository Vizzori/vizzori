import { askModel, type ModelConnection } from "../model/ask.ts";
import type { RunMeter, Stop } from "../model/meter.ts";
import type {
  Message,
  ModelFailure,
  Question,
  ToolCall,
  ToolResult,
} from "../model/question.ts";
import type { Tool } from "./tools/tool.ts";

/** What an agent is asked to do, and with what. */
export interface Task extends Omit<Question, "messages" | "tools"> {
  readonly text: string;
  readonly tools: readonly Tool[];
}

export type ConversationEnd =
  | { readonly kind: "answered"; readonly model: string; readonly text: string }
  | { readonly kind: "stopped"; readonly by: Stop }
  | ModelFailure;

/**
 * Asks, runs the tools the model calls, and asks again, until it answers without calling one.
 *
 * All that belongs to the conversation is made here and gone at its end, so reviews that run at the
 * same time share nothing. A tool that breaks is an exception: the model must not hear of it as if
 * the code were like that.
 */
export async function converse(
  connection: ModelConnection,
  { text, ...task }: Task,
  meter: RunMeter,
): Promise<ConversationEnd> {
  const messages: Message[] = [{ kind: "task", text }];
  for (;;) {
    const reply = await askModel(connection, { ...task, messages }, meter);
    if (reply.kind !== "answered") return reply;
    const { answer } = reply;
    if (answer.toolCalls.length === 0)
      return { kind: "answered", model: answer.model, text: answer.text };

    const results = await runTools(task.tools, answer.toolCalls, meter.signal);
    if (results === "stopped")
      return { kind: "stopped", by: meter.stop() ?? "cancelled" };
    messages.push(
      { kind: "answer", answer },
      { kind: "tool results", results },
    );
  }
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
  return { callId: id, ...(await tool.run(input, signal)) };
}
