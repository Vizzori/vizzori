import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { onTestFinished } from "vitest";
import { isCommitSha, type CommitSha } from "../../src/git/commit.ts";
import type { GitProgram } from "../../src/git/process.ts";
import { openSnapshot } from "../../src/git/snapshot.ts";
import type { ToolAnswer } from "../../src/think/tools/tool.ts";
import { readOnlyTools } from "../../src/think/read-only-tools.ts";

const PATH = process.env["PATH"] ?? "";

export const GIT: GitProgram = { searchPath: PATH, timeLimitMs: 20_000 };

/** A real git repository in a temporary folder. It is gone when the test ends. */
export interface TestRepository {
  readonly folder: string;
  git(...args: string[]): string;
  write(files: Readonly<Record<string, string | Buffer>>): void;
  link(path: string, target: string): void;
  submodule(path: string): void;
  commit(): CommitSha;
}

export function makeRepository(): TestRepository {
  const folder = mkdtempSync(join(tmpdir(), "vizzori-repo-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const git = (...args: string[]): string =>
    execFileSync("git", args, {
      cwd: folder,
      encoding: "utf8",
      timeout: 20_000,
      env: {
        PATH,
        GIT_CONFIG_GLOBAL: devNull,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    }).trim();
  git("init", "--quiet", "--initial-branch=main");
  return {
    folder,
    git,
    write(files) {
      for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(folder, path)), { recursive: true });
        writeFileSync(join(folder, path), content);
      }
    },
    link(path, target) {
      symlinkSync(target, join(folder, path));
    },
    submodule(path) {
      mkdirSync(join(folder, path));
      git(
        "update-index",
        "--add",
        "--cacheinfo",
        `160000,${"1".repeat(40)},${path}`,
      );
    },
    commit() {
      git("add", "--all");
      git("commit", "--quiet", "--allow-empty", "--message=test");
      const sha = git("rev-parse", "HEAD");
      if (!isCommitSha(sha)) throw new Error(`git named a commit ${sha}`);
      return sha;
    },
  };
}

/** Calls a tool the way the model does: by its name, with whatever input it made up. */
export type Call = (tool: string, input: unknown) => Promise<ToolAnswer>;

export async function toolsAt(
  folder: string,
  commit: CommitSha,
): Promise<Call> {
  const { signal } = new AbortController();
  const opened = await openSnapshot({ folder, program: GIT }, commit, signal);
  if (!opened.ok) throw new Error(opened.reason);
  const tools = readOnlyTools(opened.snapshot, () => {});
  return async (name, input) => {
    const tool = tools.find((one) => one.name === name);
    if (tool === undefined) throw new Error(`no tool ${name}`);
    return tool.run(input, signal);
  };
}
