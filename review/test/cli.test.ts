import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

interface Ended {
  readonly code: number | string | null | undefined;
  readonly out: string;
  readonly err: string;
}

/** Runs the command as a person does: a process of its own. */
function vizzori(...args: string[]): Promise<Ended> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [CLI, ...args],
      { timeout: 10_000 },
      (failure, out, err) => {
        resolve({ code: failure === null ? 0 : failure.code, out, err });
      },
    );
  });
}

test("REVIEW-FAIL-LOUD: a review that is not built yet did not happen", async () => {
  const ended = await vizzori(
    "review",
    "--base",
    "main",
    "--head",
    "my-branch",
  );

  expect(ended.code).toBe(1);
  expect(ended.err).toContain("did not happen");
  expect(ended.out).toBe("");
});

test("REVIEW-COMMAND: help names the command and exits without an error", async () => {
  const ended = await vizzori("--help");

  expect(ended.code).toBe(0);
  expect(ended.out).toContain("vizzori review --base");
  expect(ended.err).toBe("");
});

test.each([[["revue"]], [[]]])(
  "a command we do not have is refused: %j",
  async (args) => {
    const ended = await vizzori(...args);

    expect(ended.code).toBe(2);
    expect(ended.err).toContain("usage: vizzori");
    expect(ended.out).toBe("");
  },
);
