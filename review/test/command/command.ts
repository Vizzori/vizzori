import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { onTestFinished } from "vitest";
import { TOKEN } from "../model/names.ts";
import { startStub, type Say, type Script, type Stub } from "../model/stub.ts";
import { makeRepository, type TestRepository } from "../think/repository.ts";
import { PATIENCE_MS } from "../patience.ts";

const CLI = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));

/** The command waits a hundredth of what it waits elsewhere before it asks something again. */
export const HURRIED = { VIZZORI_PAUSE_PERCENT: "1" };

export interface Ended {
  readonly code: number | null;
  readonly out: string;
  readonly err: string;
}

export interface Started {
  readonly process: ChildProcess;
  readonly ended: Promise<Ended>;
}

/** Runs the command as a person does: a process of its own, in a folder. */
export function start(
  args: readonly string[],
  where: {
    readonly folder: string;
    readonly environment?: Readonly<Record<string, string>>;
    /** Starts it as another program of ours would, with a channel to that one. */
    readonly hear?: (message: unknown) => void;
  },
): Started {
  const { hear } = where;
  const child = spawn(process.execPath, [CLI, ...args], {
    cwd: where.folder,
    env: {
      PATH: process.env["PATH"] ?? "",
      ...HURRIED,
      ...where.environment,
    },
    stdio: ["ignore", "pipe", "pipe", ...(hear ? ["ipc" as const] : [])],
    timeout: PATIENCE_MS,
    // On Windows this gives it a console of its own. Ctrl+C there must not reach the tests.
    windowsHide: true,
  });
  if (hear) child.on("message", hear);
  let out = "";
  let err = "";
  child.stdout?.on("data", (chunk: Buffer) => (out += chunk.toString("utf8")));
  child.stderr?.on("data", (chunk: Buffer) => (err += chunk.toString("utf8")));
  return {
    process: child,
    ended: new Promise((resolve) => {
      child.on("close", (code) => resolve({ code, out, err }));
    }),
  };
}

export function emptyFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "vizzori-command-"));
  // Windows removes no folder a program still runs in, and one that was killed needs a moment to go.
  onTestFinished(() =>
    rm(folder, { recursive: true, force: true, maxRetries: 20 }),
  );
  return folder;
}

export type Files = Readonly<Record<string, string | Buffer>>;

/** A repository where the branch `my-branch` changes what is on `main`. */
export function branchOf(before: Files, after: Files): TestRepository {
  const repository = makeRepository();
  repository.write({ "README.md": "A shop.\n", ...before });
  repository.commit();
  repository.git("switch", "--quiet", "--create", "my-branch");
  repository.write(after);
  repository.commit();
  repository.git("switch", "--quiet", "main");
  return repository;
}

export interface Desk {
  readonly run: Stub;
  readonly repository: TestRepository;
  /** Where this desk's records are. */
  readonly records: string;
  readonly environment: Readonly<Record<string, string>>;
  start(...more: string[]): Started;
  review(...more: string[]): Promise<Ended>;
}

export const BRANCHES = ["--base", "main", "--head", "my-branch"];

/** All that one review needs: a repository, a model that answers by the steps, a place for records. */
export async function deskWith(
  steps: Script,
  repository: TestRepository = divides(),
): Promise<Desk> {
  const run = await startStub(steps);
  const state = emptyFolder();
  const environment = {
    VIZZORI_MODEL_URL: run.url,
    VIZZORI_MODEL_TOKEN: TOKEN,
    XDG_STATE_HOME: state,
  };
  const begin = (...more: string[]): Started =>
    start(["review", ...BRANCHES, ...more], {
      folder: repository.folder,
      environment,
    });
  return {
    run,
    repository,
    records: join(state, "vizzori", "runs"),
    environment,
    start: begin,
    review: (...more) => begin(...more).ended,
  };
}

/** The branch adds a division by a count that can be zero, on line 2. */
export function divides(): TestRepository {
  return branchOf(
    { "src/price.ts": "export const share = (total, count) =>\n  total;\n" },
    {
      "src/price.ts":
        "export const share = (total, count) =>\n  total / count;\n",
    },
  );
}

export const DIVISION = {
  path: "src/price.ts",
  side: "new",
  from_line: 2,
  to_line: 2,
  kind: "correctness",
  problem: "The total is divided by a count that can be zero.",
  failure: "An empty cart: count is 0.",
  consequence: "The share is Infinity and is written to the invoice.",
  severity: "high",
  confidence: "medium",
};

export const findings = (...list: readonly object[]): Say => ({
  kind: "answer",
  parts: [{ text: JSON.stringify({ findings: list }) }],
  tokens: { input: 10_000, output: 500 },
});

/** What the second agent says about one finding. */
export const verdict = (word: string, more: Partial<Say> = {}): Say => ({
  kind: "answer",
  parts: [{ text: JSON.stringify({ why: WHY, verdict: word }) }],
  tokens: { input: 1_000, output: 100 },
  ...more,
});

export const WHY = "Line 2 divides, and nobody checks the count before.";

/** The record the command says it wrote. */
export function recordNamedIn({ out, err }: Ended): {
  readonly file: string;
  readonly text: string;
  readonly record: unknown;
} {
  const file = /^Record: (.+)$/m.exec(out + err)?.[1];
  if (file === undefined) throw new Error(`no record in: ${out}${err}`);
  const text = readFileSync(file, "utf8");
  const record: unknown = JSON.parse(text);
  return { file, text, record };
}
