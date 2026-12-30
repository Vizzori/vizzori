import type Anthropic from "@anthropic-ai/sdk";

/** Everything the model gets. The same fields for every agent of the review. */
export interface Question {
  readonly model: string;
  readonly effort: Effort;
  /** One answer, thinking included, ends here. */
  readonly maxTokens: number;
  readonly system: string;
  readonly tools: readonly OfferedTool[];
  /**
   * The model may call no tool in this answer. The tools stay in the question all the same: without
   * them the provider would refuse the thinking of the answers before.
   */
  readonly noTools?: boolean;
  /** JSON Schema of the answer. The provider holds the model to it, except for a few rare cases. */
  readonly answerSchema: AnswerSchema;
  /**
   * The conversation so far. It only grows. The provider ties the model's thinking to everything
   * that was said before it, and refuses a request where that has changed.
   */
  readonly messages: readonly Message[];
}

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export type AnswerSchema = Readonly<Record<string, unknown>>;

export interface OfferedTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: "object";
    readonly properties: Readonly<Record<string, object>>;
    readonly required: readonly string[];
    readonly additionalProperties: false;
  };
}

export type Message =
  /** All texts but the last begin other conversations as well, word for word. */
  | { readonly kind: "task"; readonly texts: readonly string[] }
  | { readonly kind: "answer"; readonly answer: Answer }
  | { readonly kind: "tool results"; readonly results: readonly ToolResult[] };

export interface Answer {
  /** As the provider names it. */
  readonly model: string;
  /** Of an answer that calls no tool, the part that is meant for us. */
  readonly text: string;
  readonly toolCalls: readonly ToolCall[];
  /** The whole answer as it came. It goes back unchanged. */
  readonly content: readonly Anthropic.ContentBlockParam[];
}

export interface ToolCall {
  readonly id: string;
  readonly name: string;
  /** Whatever the model made up. The tool checks it. */
  readonly input: unknown;
}

export interface ToolResult {
  readonly callId: string;
  readonly ok: boolean;
  readonly text: string;
}

/** Why there is no answer, and will be none. */
export interface ModelFailure {
  readonly kind: "failed";
  readonly reason: FailureReason;
  /** For a person, never for a decision. It may quote what the other side sent. */
  readonly detail: string;
}

export type FailureReason =
  /** Silence, a broken connection, or a server in trouble, as often as we may ask. */
  | "no answer"
  /** It gets too many requests, and we may wait no longer. The next question would be refused as well. */
  | "asked too often"
  | "budget spent"
  | "pass closed"
  | "request refused"
  | "model refused"
  /** It did not fit, so its end is missing. */
  | "answer cut"
  | "answer unreadable"
  /** Without a price nobody can hold the limit on money. */
  | "no price";

export function failed(reason: FailureReason, detail: string): ModelFailure {
  return { kind: "failed", reason, detail };
}
