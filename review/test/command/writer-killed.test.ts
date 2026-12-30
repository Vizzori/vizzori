import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { reviewPullRequest } from "../../src/command/pull-request/start.ts";
import { pullRequestDesk } from "../host/pull-request-desk.ts";
import { emptyFolder } from "./command.ts";

/** In place of our program: a review that finds something, and a step that writes and is killed. */
const KILLED = `
const args = process.argv.slice(2);
if (args.includes("--no-message"))
  process.send({ kind: "record", file: "run.json" }, () => {
    process.stdout.write("One finding.\\nRecord: run.json\\n");
    process.disconnect();
  });
else if (!args.includes("--check")) END;
`;

describe("the step that writes is killed: the review is paid for, and is shown", () => {
  test.each([
    ["by a signal", 'process.kill(process.pid, "SIGKILL")'],
    // As Windows does it: a code and no word.
    ["and has only a code", "process.exit(1)"],
  ])("%s", async (_name, end) => {
    const { host, environment } = await pullRequestDesk("GitHub", []);
    const folder = emptyFolder();
    const program = join(folder, "vizzori.mjs");
    writeFileSync(program, KILLED.replace("END", end));

    const { code, out, err } = await reviewPullRequest(
      host.link,
      {
        record: undefined,
        reviewer: undefined,
        timeLimitMs: undefined,
        asked: true,
      },
      {
        folder,
        program,
        environment: { ...environment, PATH: process.env["PATH"] },
        home: folder,
        cancel: new AbortController().signal,
        tell: () => undefined,
        onPause: () => undefined,
        handOn: () => undefined,
      },
    );

    expect(code).toBe(1);
    expect(out).toBe("One finding.\nRecord: run.json\n");
    expect(err).toMatch(/^The message was not written: a step was /);
    expect(err).toContain("vizzori review publish");
    expect(err).not.toContain("did not happen");
  });
});
