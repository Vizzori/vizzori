import { readModelAddress } from "../../src/model/address.ts";
import type { ModelConnection } from "../../src/model/ask.ts";
import {
  startMeter,
  type RunLimits,
  type RunMeter,
} from "../../src/model/meter.ts";
import { MODELS } from "../reviewer/release.ts";
import { TOKEN } from "./names.ts";
import {
  startStub,
  type Say,
  type Script,
  type Stub,
  type StubStep,
} from "./stub.ts";

export type Step = StubStep;
export type AnswerStep = Say;

export interface FakeRun {
  readonly run: Stub;
  readonly connection: ModelConnection;
}

/** A model that answers by the steps, and the way to it: the same way as to a real one. */
export async function fakeModel(
  steps: Script,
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
      models: MODELS,
      attempts: 3,
      paidAttempts: 3,
      firstPauseMs: 10,
      silenceLimitMs: 5_000,
      onPause: () => undefined,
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
