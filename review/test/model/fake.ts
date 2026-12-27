import { readModelAddress } from "../../src/model/address.ts";
import type { ModelConnection } from "../../src/model/ask.ts";
import {
  startMeter,
  type RunLimits,
  type RunMeter,
} from "../../src/model/meter.ts";
import { MODEL, TOKEN } from "./names.ts";
import { startStub, type Say, type Stub, type StubStep } from "./stub.ts";

export { MODEL, TOKEN } from "./names.ts";

export type Step = StubStep;
export type AnswerStep = Say;

export interface FakeRun {
  readonly run: Stub;
  readonly connection: ModelConnection;
}

/** A model that answers by the steps, and the way to it: the same way as to a real one. */
export async function fakeModel(
  steps: readonly Step[],
  patience: Partial<Omit<ModelConnection, "address">> = {},
): Promise<FakeRun> {
  const run = await startStub(steps);
  const read = readModelAddress({
    VIZZORI_MODEL_URL: run.url,
    VIZZORI_MODEL_TOKEN: TOKEN,
  });
  if (!read.ok) throw new Error(read.problem);
  return {
    run,
    connection: {
      address: read.address,
      attempts: 3,
      firstPauseMs: 10,
      silenceLimitMs: 5_000,
      ...patience,
    },
  };
}

export function meterOf(
  limits: Partial<RunLimits> = {},
  cancel: AbortSignal = new AbortController().signal,
): RunMeter {
  return startMeter(
    { turns: 20, timeMs: 20_000, microDollars: 1_000_000, ...limits },
    cancel,
  );
}

export function say(text: string): AnswerStep {
  return { kind: "answer", parts: [{ text }] };
}

/** An answer whose token counts are given as they are, right or wrong. */
export function wire(usage: Readonly<Record<string, unknown>>): Step {
  const events = [
    {
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: MODEL,
        content: [],
        stop_reason: null,
        usage,
      },
    },
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "" },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "Fine." },
    },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: "end_turn" },
      usage: { output_tokens: 1 },
    },
    { type: "message_stop" },
  ];
  return {
    kind: "raw",
    status: 200,
    headers: { "content-type": "text/event-stream" },
    body: events
      .map(
        (event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
      )
      .join(""),
  };
}
