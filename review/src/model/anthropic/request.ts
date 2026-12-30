import type Anthropic from "@anthropic-ai/sdk";
import type { Message, Question } from "../question.ts";

/**
 * Up to here the provider keeps what it has read, and the next request pays a twentieth for it. It
 * takes four marks at most: we use one on the system text and one on the newest message, so a task
 * may have three texts.
 */
const CACHE_MARK = { type: "ephemeral" } as const;

/**
 * The body of a request. sluice lets through only fields it knows, so a new one here is agreed with
 * sluice first. There is no tool of the provider, no address for it to fetch, and no second model.
 */
export function requestOf(
  question: Question,
): Anthropic.MessageCreateParamsNonStreaming {
  const last = question.messages.length - 1;
  return {
    model: question.model,
    max_tokens: question.maxTokens,
    thinking: { type: "adaptive" },
    output_config: {
      effort: question.effort,
      format: { type: "json_schema", schema: question.answerSchema },
    },
    // The mark on the system text covers the tools, too: they come before it.
    system: [
      {
        type: "text",
        text: question.system.toWellFormed(),
        cache_control: CACHE_MARK,
      },
    ],
    tools: question.tools.map(({ name, description, inputSchema }) => ({
      name,
      description,
      input_schema: { ...inputSchema, required: [...inputSchema.required] },
    })),
    ...(question.noTools === true
      ? { tool_choice: { type: "none" as const } }
      : {}),
    messages: question.messages.map((message, at) =>
      messageOf(message, at === last),
    ),
  };
}

function messageOf(message: Message, last: boolean): Anthropic.MessageParam {
  switch (message.kind) {
    case "answer":
      return { role: "assistant", content: [...message.answer.content] };
    case "task":
      return {
        role: "user",
        content: marked(
          message.texts.map((text, at) => ({
            type: "text",
            text: whole(text),
            ...(at < message.texts.length - 1
              ? { cache_control: CACHE_MARK }
              : {}),
          })),
          last,
        ),
      };
    case "tool results":
      return {
        role: "user",
        content: marked(
          message.results.map(({ callId, ok, text }) => ({
            type: "tool_result",
            tool_use_id: callId,
            is_error: !ok,
            content: whole(text),
          })),
          last,
        ),
      };
  }
}

/** A line cut in the middle of an emoji leaves half a character, and the provider refuses those. */
function whole(text: string): string {
  return text.toWellFormed();
}

type Marked = Anthropic.TextBlockParam | Anthropic.ToolResultBlockParam;

function marked(blocks: Marked[], last: boolean): Marked[] {
  return blocks.map((block, at) =>
    last && at === blocks.length - 1
      ? { ...block, cache_control: CACHE_MARK }
      : block,
  );
}
