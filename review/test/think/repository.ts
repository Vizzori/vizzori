import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { onTestFinished } from "vitest";
import { startMask } from "../../src/finding/clean/keys.ts";
import { isCommitSha, type CommitSha } from "../../src/git/commit.ts";
import { NO_FILE, type GitProgram } from "../../src/git/process.ts";
import { readOutside } from "../../src/git/remote/outside.ts";
import { openSnapshot } from "../../src/git/snapshot.ts";
import { findGit } from "../../src/git/version/find.ts";
import type { Reach } from "../../src/think/tools/answers.ts";
import type { ToolAnswer } from "../../src/think/tools/tool.ts";
import { readOnlyTools } from "../../src/think/read-only-tools.ts";
import { WINDOWS } from "../windows.ts";
import { PATIENCE_MS } from "../patience.ts";

const PATH = process.env["PATH"] ?? "";

export const GIT: GitProgram = {
  ...findGit(PATH, tmpdir()),
  timeLimitMs: PATIENCE_MS,
  outside: readOutside({}),
};

/**
 * A repository from another system holds names a file cannot have on Windows, and links, which need
 * a right there. The review reads what git stores, so there such a file is only put into git.
 */
const fitsOnWindows = (path: string): boolean =>
  !/[<>:"|?*\n]|[ .](?:\/|$)/.test(path);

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
  // Windows removes no folder a program still runs in, and one that was killed needs a moment to go.
  onTestFinished(() =>
    rm(folder, { recursive: true, force: true, maxRetries: 20 }),
  );
  const run = (args: readonly string[], input: string | Buffer = ""): string =>
    execFileSync("git", args, {
      cwd: folder,
      input,
      encoding: "utf8",
      timeout: PATIENCE_MS,
      env: {
        PATH,
        GIT_CONFIG_GLOBAL: NO_FILE,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    }).trim();
  const git = (...args: string[]): string => run(args);
  const onlyInGit = new Set<string>();
  const stage = (entry: string): string =>
    git(
      ...["-c", "core.protectNTFS=false"],
      ...["update-index", "--add", "--cacheinfo", entry],
    );
  const putIntoGit = (
    path: string,
    mode: string,
    content: string | Buffer,
  ): void => {
    const object = run(["hash-object", "-w", "--stdin"], content);
    stage(`${mode},${object},${path}`);
    onlyInGit.add(path);
  };
  /** What is staged now and has no file: not what was removed since, or lies on another branch. */
  const stagedOnly = (): readonly string[] =>
    git("ls-files", "--stage", "-z")
      .split("\0")
      .flatMap((line) => {
        const [, mode, object, path = ""] =
          /^(\d+) (\w+) 0\t(.*)$/s.exec(line) ?? [];
        return onlyInGit.has(path) && !existsSync(join(folder, path))
          ? [`${mode},${object},${path}`]
          : [];
      });
  git("init", "--quiet", "--initial-branch=main");
  // Only git for Windows knows it. Without it a path there ends at 260 characters.
  git("config", "core.longPaths", "true");
  return {
    folder,
    git,
    write(files) {
      for (const [path, content] of Object.entries(files)) {
        if (WINDOWS && !fitsOnWindows(path)) {
          putIntoGit(path, "100644", content);
          continue;
        }
        mkdirSync(dirname(join(folder, path)), { recursive: true });
        writeFileSync(join(folder, path), content);
      }
    },
    link(path, target) {
      if (WINDOWS) putIntoGit(path, "120000", target);
      else symlinkSync(target, join(folder, path));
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
      // To git a file that is not in the folder was deleted.
      const staged = stagedOnly();
      git("add", "--all");
      for (const entry of staged) stage(entry);
      git("commit", "--quiet", "--allow-empty", "--message=test");
      const sha = git("rev-parse", "HEAD");
      if (!isCommitSha(sha)) throw new Error(`git named a commit ${sha}`);
      return sha;
    },
  };
}

/** For tools that nothing is closed to, and whose reading nobody counts. */
export const EVERYTHING: Reach = {
  closed: { patterns: [], files: new Set() },
  onRead: () => {},
  onDiffRead: () => {},
  onClosed: () => {},
  mask: startMask(),
};

/** Calls a tool the way the model does: by its name, with whatever input it made up. */
export type Call = (tool: string, input: unknown) => Promise<ToolAnswer>;

export async function toolsAt(
  folder: string,
  commit: CommitSha,
): Promise<Call> {
  const { signal } = new AbortController();
  const opened = await openSnapshot({ folder, program: GIT }, commit, signal);
  if (!opened.ok) throw new Error(opened.reason);
  const tools = readOnlyTools(opened.snapshot, [], EVERYTHING);
  return async (name, input) => {
    const tool = tools.find((one) => one.name === name);
    if (tool === undefined) throw new Error(`no tool ${name}`);
    return tool.run(input, signal);
  };
}
