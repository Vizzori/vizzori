import type Anthropic from "@anthropic-ai/sdk";
import type { Tokens } from "../prices.ts";
import {
  failed,
  type Answer,
  type ModelFailure,
  type ToolCall,
} from "../question.ts";

export type ReadAnswer =
  { readonly kind: "answered"; readonly answer: Answer } | ModelFailure;

/** An answer counts only when it is whole. Everything else is a failure, never "no findings". */
export function readAnswer(message: Anthropic.Message): ReadAnswer {
  const reason = message.stop_reason;
  switch (reason) {
    case "end_turn":
    case "tool_use":
      return readContent(message, reason);
    case "refusal":
      return failed(
        "model refused",
        `category: ${message.stop_details?.category ?? "not named"}`,
      );
    case "max_tokens":
    case "model_context_window_exceeded":
      return failed("answer cut", reason);
    case "schema_enforcement_failed":
    case "stop_sequence":
    case "pause_turn":
    case null:
    default:
      return failed("answer unreadable", `it ended with ${String(reason)}`);
  }
}

function readContent(
  message: Anthropic.Message,
  reason: "end_turn" | "tool_use",
): ReadAnswer {
  const texts: string[] = [];
  const toolCalls: ToolCall[] = [];
  for (const block of message.content) {
    if (block.type === "text") texts.push(block.text);
    if (block.type === "tool_use") toolCalls.push(block);
  }
  // What comes before the last text was said on the way to it.
  const text = texts.at(-1) ?? "";
  if (reason === "tool_use" && toolCalls.length === 0)
    return failed("answer unreadable", "it calls a tool and names none");
  if (reason === "end_turn" && toolCalls.length > 0)
    return failed("answer unreadable", "it is finished and calls a tool");
  if (reason === "end_turn" && text.trim() === "")
    return failed("answer unreadable", "it is empty");
  return {
    kind: "answered",
    answer: { model: message.model, text, toolCalls, content: message.content },
  };
}

/** A count that is not a number would switch the limit on money off, so it is no count at all. */
export function readTokens(
  usage: Partial<Anthropic.Usage> | undefined,
): Tokens | undefined {
  const input = count(usage?.input_tokens);
  const cacheWrite = count(usage?.cache_creation_input_tokens ?? 0);
  const cacheRead = count(usage?.cache_read_input_tokens ?? 0);
  const output = count(usage?.output_tokens);
  if (
    input === undefined ||
    cacheWrite === undefined ||
    cacheRead === undefined ||
    output === undefined
  )
    return undefined;
  return { input, cacheWrite, cacheRead, output };
}

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}
