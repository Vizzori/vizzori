import Anthropic from "@anthropic-ai/sdk";
import { failed, type ModelFailure } from "../question.ts";

/** It may work in a moment. */
export interface TryAgain {
  readonly kind: "try again";
  /** The other side asked for at least this pause. */
  readonly askedPauseMs: number;
  readonly detail: string;
}

/** An error inside an answer that had already begun has a type and no status. */
const STATUS_OF: ReadonlyMap<string | null, number> = new Map([
  ["invalid_request_error", 400],
  ["authentication_error", 401],
  ["billing_error", 402],
  ["permission_error", 403],
  ["not_found_error", 404],
  ["request_too_large", 413],
  ["rate_limit_error", 429],
]);

/** Decides whether the same request may be sent once more. What was refused may not. */
export function failureOf(error: unknown): ModelFailure | TryAgain {
  if (
    !(error instanceof Anthropic.APIError) ||
    error instanceof Anthropic.APIConnectionError
  ) {
    // The connection broke or fell silent, or what came was not an answer of a model.
    return { kind: "try again", askedPauseMs: 0, detail: shown(error) };
  }
  const status = error.status ?? STATUS_OF.get(error.type) ?? 500;
  // This one is called a rate limit and passes only with the month.
  if (status === 402 || error.errorCode === "enforced_spend_limit_reached")
    return failed("budget spent", shown(error));
  if (status === 401 || status === 403)
    return failed("pass closed", shown(error));
  if (status !== 429 && status < 500)
    return failed("request refused", shown(error));
  return {
    kind: "try again",
    askedPauseMs: pauseAskedBy(error.headers),
    detail: shown(error),
  };
}

/** `Retry-After` holds seconds or a date. */
function pauseAskedBy(headers: Headers | undefined): number {
  const asked = headers?.get("retry-after") ?? "";
  const ms = /^\d+$/.test(asked)
    ? Number(asked) * 1_000
    : Date.parse(asked) - Date.now();
  return Number.isNaN(ms) ? 0 : Math.max(0, ms);
}

const MAX_DETAIL = 300;

function shown(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.slice(0, MAX_DETAIL);
}
