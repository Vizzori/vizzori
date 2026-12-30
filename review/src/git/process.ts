import { spawn } from "node:child_process";
import type { Outside } from "./remote/outside.ts";
import type { FoundGit } from "./version/find.ts";

/**
 * "No file", for a setting that names a file git opens. It is not for one that names a folder: on
 * Windows something can lie below it. As a file git knows this name on every system. The one Node.js
 * has for Windows, `\\.\nul`, it cannot open.
 */
export const NO_FILE = "/dev/null";

const MAX_ERROR_BYTES = 4_096;

/** So long git has to end the programs it started itself, and to remove its locks. */
const GRACE_MS = 3_000;

/** Git did something it should not have. The code is for programs, the message for people. */
export class GitFailure extends Error {
  readonly code: "git did not start" | "git failed";

  constructor(code: GitFailure["code"], message: string) {
    super(`${code}: ${message}`);
    this.code = code;
  }
}

/** How git is started. The command reads both from its surroundings once, when it starts. */
export interface GitProgram extends FoundGit {
  /** One call that takes longer is stopped. */
  readonly timeLimitMs: number;
  readonly outside: Outside;
}

export interface GitCall {
  readonly program: GitProgram;
  /** The folder git runs in. */
  readonly folder: string;
  readonly args: readonly string[];
  /** Git is stopped once it has written this much. */
  readonly maxBytes: number;
  /** Settings nobody else may see. Arguments are visible to everybody on this computer. */
  readonly secretSettings?: Readonly<Record<string, string>>;
  /** Hosts it reaches without a proxy. Git has no setting for them, only a variable. */
  readonly noProxy?: string;
}

export type GitAnswer =
  | {
      readonly kind: "ended";
      readonly exit: number;
      readonly out: Buffer;
      readonly err: string;
    }
  | { readonly kind: "cut"; readonly out: Buffer }
  | { readonly kind: "too slow" };

/**
 * The only place that starts a process.
 *
 * Git gets an environment of its own, so nothing on this computer changes what it reads: no
 * settings of the user or the system, no replaced objects, no repository named by a variable. It
 * never asks for a password.
 */
export function runGit(call: GitCall, signal: AbortSignal): Promise<GitAnswer> {
  signal.throwIfAborted();
  const { file, searchPath } = call.program;
  if (file === undefined)
    return Promise.reject(
      new GitFailure(
        "git did not start",
        "there is none on the PATH, or only one in the repository of the current folder, which may come from the code under review; a git at a network path is not used",
      ),
    );
  const timeout = AbortSignal.timeout(call.program.timeLimitMs);
  const end = AbortSignal.any([signal, timeout]);
  const child = spawn(file, call.args, {
    cwd: call.folder,
    env: {
      PATH: searchPath,
      LC_ALL: "C",
      GIT_ATTR_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: NO_FILE,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_LITERAL_PATHSPECS: "1",
      GIT_NO_REPLACE_OBJECTS: "1",
      GIT_OPTIONAL_LOCKS: "0",
      GIT_TERMINAL_PROMPT: "0",
      ...(call.noProxy === undefined ? {} : { no_proxy: call.noProxy }),
      ...asVariables(call.secretSettings ?? {}),
    },
    // On Windows a step of a review has no window, and there each git would open one.
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  return new Promise((resolve, reject) => {
    const out: Buffer[] = [];
    let size = 0;
    let err = "";
    let ended = false;
    // Not when its output is closed: a program that git left behind may hold that for long.
    const stopped = (): void => {
      if (signal.aborted) reject(signal.reason);
      else resolve({ kind: "too slow" });
    };
    const stop = (): void => {
      if (ended) return stopped();
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), GRACE_MS).unref();
    };
    end.addEventListener("abort", stop, { once: true });
    child.on("exit", () => {
      ended = true;
      if (end.aborted) stopped();
    });
    child.stdout.on("data", (chunk: Buffer) => {
      out.push(chunk);
      size += chunk.length;
      if (size <= call.maxBytes) return;
      child.kill("SIGKILL");
      resolve({
        kind: "cut",
        out: Buffer.concat(out).subarray(0, call.maxBytes),
      });
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (err.length < MAX_ERROR_BYTES) err += chunk.toString("utf8");
    });
    child.on("error", (failure) => {
      end.removeEventListener("abort", stop);
      reject(new GitFailure("git did not start", failure.message));
    });
    child.on("close", (exit, killedBy) => {
      end.removeEventListener("abort", stop);
      if (exit === null)
        reject(new GitFailure("git failed", `stopped by ${killedBy}`));
      else
        resolve({
          kind: "ended",
          exit,
          out: Buffer.concat(out),
          err: err.trim(),
        });
    });
  });
}

/** The way git itself has for settings that come from the environment. */
function asVariables(
  settings: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const pairs = Object.entries(settings);
  return Object.fromEntries([
    ["GIT_CONFIG_COUNT", String(pairs.length)],
    ...pairs.flatMap(([name, value], at) => [
      [`GIT_CONFIG_KEY_${at}`, name],
      [`GIT_CONFIG_VALUE_${at}`, value],
    ]),
  ]);
}
