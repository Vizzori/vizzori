import { setTimeout as wait } from "node:timers/promises";
import { pauseFor, type OnPause } from "../pause/pause.ts";
import type { ModelAddress } from "./address.ts";
import { send } from "./anthropic/send.ts";
import type { RunMeter, Stop } from "./meter.ts";
import { costOf, type ModelTable } from "./prices.ts";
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

    const started = performance.now();
    const { end, tokens, costKnown, requestId } = await send(
      connection.address,
      question,
      connection.silenceLimitMs,
      meter.signal,
    );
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
    });
    switch (end.kind) {
      case "answered":
      case "failed":
        return end;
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
      connection.onPause(pauseFor("the model", waitedMs));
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
