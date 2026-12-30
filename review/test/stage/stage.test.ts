import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, vi } from "vitest";
import { runStage } from "../../src/stage/stage.ts";
import {
  BRANCHES,
  deskWith,
  emptyFolder,
  recordNamedIn,
} from "../command/command.ts";
import { PATIENCE_MS } from "../patience.ts";

const CLI = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));

test("ARCH-RUN-RECORD: a step that is told to stop still writes what it cost", async () => {
  const desk = await deskWith([{ kind: "nothing", then: "silence" }]);
  const stop = new AbortController();
  const ending = runStage(
    {
      program: CLI,
      args: ["review", ...BRANCHES],
      folder: desk.repository.folder,
      environment: { PATH: process.env["PATH"], ...desk.environment },
      timeLimitMs: 60_000,
      tell: () => undefined,
      onPause: () => undefined,
    },
    stop.signal,
  );
  await vi.waitFor(
    () => expect(desk.run.requests()).toHaveLength(1),
    PATIENCE_MS,
  );

  stop.abort();

  const { code, out, err } = await ending;
  expect(code).toBe(1);
  const { file, record } = recordNamedIn({ code, out, err });
  expect(dirname(file)).toBe(desk.records);
  expect(record).toMatchObject({
    outcome: { kind: "stopped", by: "cancelled" },
  });
});

/** It says what it hears, and goes on all the same. */
const DEAF = `
process.on("message", (word) => process.stderr.write("word " + word + ";"));
process.on("SIGTERM", () => process.stderr.write("signal;"));
process.stderr.write("ready;");
setInterval(() => {}, 1_000);
`;

test("a step is asked by a word to stop, and ended when it has not after 15 seconds", async () => {
  const folder = emptyFolder();
  const program = join(folder, "deaf.mjs");
  writeFileSync(program, DEAF);
  const stop = new AbortController();
  let said = "";
  const ended = vi.fn<(why: unknown) => void>();
  const ending = runStage(
    {
      program,
      args: [],
      folder,
      environment: { PATH: process.env["PATH"] },
      timeLimitMs: 60_000,
      tell: (text) => (said += text),
      onPause: () => undefined,
    },
    stop.signal,
  ).catch(ended);
  await vi.waitFor(() => expect(said).toBe("ready;"), PATIENCE_MS);
  // Only the wait for the step. What the test waits for goes by the real time.
  const wait = vi.spyOn(globalThis, "setTimeout");

  stop.abort();

  const [end, graceMs] = wait.mock.calls[0] ?? [];
  wait.mockRestore();
  await vi.waitFor(() => expect(said).toBe("ready;word stop;"), PATIENCE_MS);
  expect(graceMs).toBe(15_000);
  expect(ended).not.toHaveBeenCalled();
  end?.();
  await ending;
  expect(ended).toHaveBeenCalledWith(new Error("a step was ended by SIGKILL"));
});
