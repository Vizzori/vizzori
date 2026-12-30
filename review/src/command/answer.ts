import type { GitProgram } from "../git/process.ts";
import { readOutside } from "../git/remote/outside.ts";
import { findGit } from "../git/version/find.ts";
import type { Patience } from "../host/request.ts";
import { readModelAddress } from "../model/address.ts";
import type { ModelConnection } from "../model/ask.ts";
import type { ModelTable } from "../model/prices.ts";
import { readOwnPauses, type OwnPauses } from "../pause/own.ts";
import type { OnPause } from "../pause/pause.ts";

/** What the command says, and the exit code it says it with. */
export interface Answer {
  readonly code: 0 | 1 | 2;
  readonly out?: string;
  readonly err?: string;
}

/** What the command finds around it when it starts. Nothing else is read from there later. */
export interface Surroundings {
  readonly folder: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** The home folder of the person. */
  readonly home: string;
  readonly cancel: AbortSignal;
  /** Says something before the answer is there. */
  readonly tell: (text: string) => void;
  /** Tells whoever started this process that somebody has to be left alone. */
  readonly onPause: OnPause;
  /** The file this program was started with, to start it once more for a step. */
  readonly program: string;
  /** Leaves something for the process that started this one, if one of ours did. */
  readonly handOn: (result: object) => void;
}

export const misunderstood = (problem: string, usage: string): Answer => ({
  code: 2,
  err: `${problem}\n\n${usage}`,
});

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const GIT_TIME_LIMIT_MS = 60_000;

export function gitOf({ environment, folder }: Surroundings): GitProgram {
  return {
    ...findGit(environment["PATH"] ?? "", folder),
    timeLimitMs: GIT_TIME_LIMIT_MS,
    outside: readOutside(environment),
  };
}

export const patienceOf = ({
  cancel,
  onPause,
  environment,
}: Surroundings): Patience => ({
  signal: cancel,
  onPause,
  pauses: pausesIn(environment),
});

function pausesIn(environment: Surroundings["environment"]): OwnPauses {
  const read = readOwnPauses(environment);
  // The command refuses a wrong one before it gets here.
  if (!read.ok) throw new Error(read.problem);
  return read.value;
}

/** How long we bear with a model. */
const PATIENCE: Pick<
  ModelConnection,
  "attempts" | "paidAttempts" | "silenceLimitMs"
> = {
  // With pauses of 3, 6, 12 seconds and so on, an overloaded model has more than six minutes to
  // recover. A review of 15 minutes that began later than that would hardly come to its end.
  attempts: 8,
  paidAttempts: 4,
  // The provider sends a sign of life every half a minute while the model thinks.
  silenceLimitMs: 120_000,
};

export function connectionOf(
  { environment, onPause }: Surroundings,
  models: ModelTable,
):
  | { readonly ok: true; readonly connection: ModelConnection }
  | { readonly ok: false; readonly problem: string } {
  const read = readModelAddress(environment);
  return read.ok
    ? {
        ok: true,
        connection: {
          ...PATIENCE,
          firstPauseMs: pausesIn(environment).model,
          onPause,
          models,
          address: read.address,
        },
      }
    : read;
}
