import { setTimeout as wait } from "node:timers/promises";
import { pauseFor, type OnPause } from "../pause/pause.ts";
import type { ModelAddress } from "./address.ts";
import { send } from "./anthropic/send.ts";
import type { RunMeter, Stop } from "./meter.ts";
import {
  costOf,
  NO_TOKENS,
  tokensIn,
  type ModelTable,
  type Price,
  type Tokens,
} from "./prices.ts";
import {
  failed,
  type Answer,
  type ModelFailure,
  type Question,
} from "./question.ts";

export interface ModelConnection {
  readonly address: ModelAddress;
  /** No other model gets a request, whoever names it. */
  readonly models: ModelTable;
  /** How often one question is asked at most. */
  readonly attempts: number;
  /**
   * How many of them may cost something and give nothing: the answer broke off, or nobody can read
   * it. A server that turns us away does it for free, so it is asked more often.
   */
  readonly paidAttempts: number;
  /** The pause before the second attempt. Each further one is twice as long. */
  readonly firstPauseMs: number;
  /** A connection on which nothing arrives for this long is broken. */
  readonly silenceLimitMs: number;
  readonly onPause: OnPause;
}

export type Reply =
  | { readonly kind: "answered"; readonly answer: Answer }
  | { readonly kind: "stopped"; readonly by: Stop }
  | ModelFailure;

/** A model that has less room than this has hardly thought when it is cut off. */
const TOKENS_AT_LEAST = 4_000;

/** All that a question tells, in tokens, as high as it may get. */
export const tokensOf = (question: Question): number =>
  tokensIn(JSON.stringify(question));

/** The question with as much room for its answer as the money allows, if that is worth asking. */
function affordable(
  question: Question,
  price: Price,
  microDollars: number,
): Question | undefined {
  const told = costOf(price, { ...NO_TOKENS, cacheWrite: tokensOf(question) });
  // One millionth less: costs are rounded up.
  const room = Math.floor(((microDollars - told - 1) * 1_000) / price.output);
  return room >= Math.min(question.maxTokens, TOKENS_AT_LEAST)
    ? { ...question, maxTokens: Math.min(question.maxTokens, room) }
    : undefined;
}

/** What an answer that broke off may have cost: all it was allowed to say, and all it was told. */
function atMost(question: Question, tokens: Tokens): Tokens {
  const { input, cacheRead, cacheWrite } = tokens;
  const toldUs = input + cacheRead + cacheWrite > 0;
  return {
    ...tokens,
    output: Math.max(tokens.output, question.maxTokens),
    ...(toldUs
      ? {}
      : {
          cacheWrite: tokensOf(question),
        }),
  };
}

/**
 * The only way to a model. Every attempt is checked against the limits of the run first and written
 * down afterwards. Another model or another address is never tried.
 */
export async function askModel(
  connection: ModelConnection,
  question: Question,
  meter: RunMeter,
): Promise<Reply> {
  const price = connection.models.priceOf(question.model);
  if (price === undefined)
    return failed(
      "no price",
      `${question.model} is not one of the allowed models`,
    );

  let waitedMs = 0;
  let paid = 0;
  for (let attempt = 1; ; attempt += 1) {
    const stop = meter.stop();
    if (stop !== undefined) return { kind: "stopped", by: stop };
    const asked = affordable(question, price, meter.microDollarsLeft());
    if (asked === undefined) return { kind: "stopped", by: "money" };

    const started = performance.now();
    const { end, costKnown, requestId, ...sent } = await send(
      connection.address,
      asked,
      connection.silenceLimitMs,
      meter.signal,
    );
    const { tokens } = sent;
    const worst = costKnown ? tokens : atMost(asked, tokens);
    meter.record({
      model: question.model,
      waitedMs,
      tookMs: Math.round(performance.now() - started),
      end: end.kind === "failed" ? end.reason : end.kind,
      detail: "detail" in end ? end.detail : "",
      requestId,
      tokens,
      microDollars: costOf(price, tokens),
      costKnown,
      atMostMicroDollars: costOf(price, worst),
    });
    switch (end.kind) {
      case "answered":
        return end;
      case "failed":
        // It was cut where the money ends, and not where an answer has to.
        return end.reason === "answer cut" &&
          asked.maxTokens < question.maxTokens
          ? { kind: "stopped", by: "money" }
          : end;
      case "stopped":
        return { kind: "stopped", by: meter.stop() ?? "cancelled" };
      case "try again":
    }

    if (!costKnown) paid += 1;
    const { askedPauseMs } = end;
    waitedMs = Math.max(
      askedPauseMs ?? 0,
      connection.firstPauseMs * 2 ** (attempt - 1),
    );
    if (askedPauseMs !== undefined)
      connection.onPause(
        pauseFor("the model", waitedMs, connection.address.key),
      );
    const why = askedPauseMs === undefined ? "no answer" : "asked too often";
    if (attempt >= connection.attempts || paid >= connection.paidAttempts)
      return failed(why, end.detail);
    if (waitedMs >= meter.timeLeftMs()) {
      return failed(
        why,
        `${end.detail}; the pause of ${waitedMs} ms is longer than the run has left`,
      );
    }
    await wait(waitedMs, undefined, { signal: meter.signal }).catch(() => {
      // Only the signal ends a pause early. The check at the top of the loop says why.
    });
  }
}
