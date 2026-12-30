import { defineConfig } from "vitest/config";
import { PATIENCE_MS } from "./test/patience.ts";
import { SkippedReporter } from "./test/skipped.ts";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/command/hears-ctrl-c.ts"],
    // Ours speaks last.
    reporters: [
      "default",
      ...(process.env["GITHUB_ACTIONS"] === undefined
        ? []
        : ["github-actions"]),
      new SkippedReporter(),
    ],
    // Many tests start the command as a process, some of them several times, and on a busy computer
    // that takes seconds. A test about time measures it itself; this only ends one that hangs.
    testTimeout: 3 * PATIENCE_MS,
    // Removing a database or a folder waits for the disk like everything else.
    hookTimeout: 3 * PATIENCE_MS,
    // Each of those processes starts git in turn. More at once is not faster, and starves the rest.
    maxWorkers: "50%",
    // No test reaches a real model. If our own address were ever lost, the SDK would go to the
    // provider; here it finds a port where nobody listens.
    env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:9" },
  },
});
