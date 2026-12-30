import { fork } from "node:child_process";
import type { Environment } from "../access/access.ts";
import { PAUSE, type OnPause, type Pause } from "../pause/pause.ts";

const MAX_OUTPUT = 4_000_000;

/** So long a stage has to put away what it has, once it is told to stop. */
const GRACE_MS = 15_000;

/** One step of a review, in a process of its own. */
export interface Stage {
  /** Our own program, the file this process was started with. */
  readonly program: string;
  readonly args: readonly string[];
  readonly folder: string;
  /** All that the stage gets. What a key opens is decided here: it holds the ones that are in it. */
  readonly environment: Environment;
  readonly timeLimitMs: number;
  /** Hears at once what the stage says beside its answer. */
  readonly tell: (text: string) => void;
  /** Hears at once when the stage has to leave somebody alone. */
  readonly onPause: OnPause;
}

export interface StageEnd {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  /** What it left for the next stage. It comes from a process that read a stranger's text. */
  readonly handedOn: unknown;
}

/** It was killed, or did not end in its time. What it had left until then is still there. */
export class StageKilled extends Error {
  readonly handedOn: unknown;

  constructor(killedBy: string | null, handedOn: unknown) {
    super(`a step was ended by ${killedBy}`);
    this.handedOn = handedOn;
  }
}

/**
 * Runs one and waits for its end. Told to stop, it gets the time to write its record: what was spent
 * so far must not get lost.
 */
export function runStage(
  { program, args, folder, environment, timeLimitMs, tell, onPause }: Stage,
  signal: AbortSignal,
): Promise<StageEnd> {
  signal.throwIfAborted();
  const child = fork(program, args, {
    cwd: folder,
    env: { ...environment },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    // On Windows a process takes those it started along when it is killed, except detached ones. The
    // stage has to outlive us for a moment: it sees that the channel is closed and writes its record.
    // Elsewhere it outlives us anyway, and detached it would not hear Ctrl+C.
    detached: process.platform === "win32",
  });
  const stop = (): void => {
    // A word and not a signal: on Windows every signal ends a process at once, record or not. When
    // the channel is closed already, it is on its way out by itself.
    child.send("stop", () => undefined);
    setTimeout(() => child.kill("SIGKILL"), GRACE_MS).unref();
  };
  const end = AbortSignal.any([signal, AbortSignal.timeout(timeLimitMs)]);
  end.addEventListener("abort", stop, { once: true });

  return new Promise((resolve, reject) => {
    let out = "";
    let err = "";
    let handedOn: unknown;
    const limited = (): void => {
      if (out.length + err.length > MAX_OUTPUT) child.kill("SIGKILL");
    };
    child.stdout?.setEncoding("utf8").on("data", (text: string) => {
      out += text;
      limited();
    });
    child.stderr?.setEncoding("utf8").on("data", (text: string) => {
      err += text;
      tell(text);
      limited();
    });
    child.on("message", (message) => {
      if (PAUSE.holds(message)) onPause(believed(message));
      else handedOn = message;
    });
    child.on("error", reject);
    child.on("close", (code, killedBy) => {
      end.removeEventListener("abort", stop);
      if (code === null) reject(new StageKilled(killedBy, handedOn));
      else resolve({ code, out, err, handedOn });
    });
  });
}

const LONGEST_PAUSE_MS = 60 * 60_000;

/**
 * Whoever took over a stage could stop everybody else with a pause that never ends. After an hour
 * somebody asks again, and is told if it is still too early.
 */
function believed({ kind, asks, key, until }: Pause): Pause {
  return {
    kind,
    asks,
    key,
    until: Math.min(until, Date.now() + LONGEST_PAUSE_MS),
  };
}
