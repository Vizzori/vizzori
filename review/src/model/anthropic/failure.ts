import Anthropic from "@anthropic-ai/sdk";
import type { Key } from "../../access/access.ts";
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
export function failureOf(error: unknown, key: Key): ModelFailure | TryAgain {
  const detail = shown(error, key);
  if (
    !(error instanceof Anthropic.APIError) ||
    error instanceof Anthropic.APIConnectionError
  ) {
    // The connection broke or fell silent, or what came was not an answer of a model.
    return { kind: "try again", askedPauseMs: 0, detail };
  }
  const status = error.status ?? STATUS_OF.get(error.type) ?? 500;
  if (status === 402 || isSpentByAnotherName(error))
    return failed("budget spent", detail);
  if (status === 401 || status === 403) return failed("pass closed", detail);
  if (status !== 429 && status < 500) return failed("request refused", detail);
  return {
    kind: "try again",
    askedPauseMs: pauseAskedBy(error.headers),
    detail,
  };
}

/**
 * Spent money comes as a rate limit from the provider, and as 422 from sluice. A limit somebody set
 * for themselves comes as a wrong request, and only its words tell it from one. Each of them ends
 * the request anyway, so if the words change, the reason is less exact and nothing more is sent.
 * Source: https://platform.claude.com/docs/en/api/rate-limits, read on 2026-12-27.
 */
function isSpentByAnotherName({
  status,
  error: body,
  errorCode,
  apiMessage,
}: InstanceType<typeof Anthropic.APIError>): boolean {
  return (
    errorCode === "enforced_spend_limit_reached" ||
    (status === 422 &&
      JSON.stringify(body ?? "").includes('"budget_exceeded"')) ||
    /^You have reached your specified (workspace )?API usage limits|^Your credit balance is too low/.test(
      apiMessage ?? "",
    )
  );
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

function shown(error: unknown, key: Key): string {
  const text = error instanceof Error ? error.message : String(error);
  return key.hideIn(text).slice(0, MAX_DETAIL);
}
