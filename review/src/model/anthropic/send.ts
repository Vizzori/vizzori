import Anthropic from "@anthropic-ai/sdk";
import type { ModelAddress } from "../address.ts";
import { NO_TOKENS, type Tokens } from "../prices.ts";
import { failed, type Question } from "../question.ts";
import { readAnswer, readTokens, type ReadAnswer } from "./answer.ts";
import { failureOf, type TryAgain } from "./failure.ts";
import { requestOf } from "./request.ts";

export interface Sent {
  readonly end: ReadAnswer | TryAgain | { readonly kind: "stopped" };
  readonly tokens: Tokens;
  /** False when the request may cost more than `tokens` say: its answer did not come to an end. */
  readonly costKnown: boolean;
  readonly requestId: string | undefined;
}

/**
 * Sends one request, once. The answer comes as a stream, so silence is noticed long before a long
 * answer is finished.
 *
 * The SDK takes much from the environment by itself: another address, another key, more headers,
 * a log of every request. Each of these is switched off here or replaced by `fetchFrom`.
 */
export async function send(
  address: ModelAddress,
  question: Question,
  silenceLimitMs: number,
  signal: AbortSignal,
): Promise<Sent> {
  const client = new Anthropic({
    baseURL: address.url,
    // Without a key here the SDK looks for one on this computer. The real one is put in below.
    apiKey: "unused",
    webhookKey: null,
    fetch: fetchFrom(address),
    timeout: silenceLimitMs,
    streamIdleTimeout: silenceLimitMs,
    // We repeat a request ourselves, because each attempt is recorded and checked against the limits.
    maxRetries: 0,
    logLevel: "off",
    openTelemetry: false,
  });
  const stream = client.messages.stream(requestOf(question), { signal });
  try {
    const message = await stream.finalMessage();
    const tokens = readTokens(message.usage);
    return {
      end:
        tokens === undefined
          ? failed("answer unreadable", "its token counts are not numbers")
          : readAnswer(message),
      tokens: tokens ?? NO_TOKENS,
      costKnown: tokens !== undefined,
      requestId: stream.request_id ?? undefined,
    };
  } catch (error) {
    return {
      end: signal.aborted ? { kind: "stopped" } : failureOf(error, address.key),
      tokens: readTokens(stream.currentMessage?.usage) ?? NO_TOKENS,
      // With a status the other side turned the request away, and that is free.
      costKnown:
        error instanceof Anthropic.APIError && error.status !== undefined,
      requestId: stream.request_id ?? undefined,
    };
  }
}

const HEADERS = ["accept", "anthropic-version", "content-type"];

/**
 * Carries the code under review to this address and to no other. A redirect would take it, and the
 * key, wherever the answer says.
 */
function fetchFrom({ key }: ModelAddress): typeof fetch {
  return (input, init) => {
    const given = new Headers(init?.headers);
    const headers = new Headers({ "x-api-key": key.reveal() });
    for (const name of HEADERS) {
      const value = given.get(name);
      if (value !== null) headers.set(name, value);
    }
    return fetch(input, { ...init, headers, redirect: "manual" });
  };
}
