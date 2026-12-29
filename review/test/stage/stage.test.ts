import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, vi } from "vitest";
import { runStage } from "../../src/stage/stage.ts";
import { BRANCHES, deskWith, recordNamedIn } from "../command/command.ts";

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
  await vi.waitFor(() => expect(desk.run.requests()).toHaveLength(1), 15_000);

  stop.abort();

  const { code, out, err } = await ending;
  expect(code).toBe(1);
  const { file, record } = recordNamedIn({ code, out, err });
  expect(dirname(file)).toBe(desk.records);
  expect(record).toMatchObject({
    outcome: { kind: "stopped", by: "cancelled" },
  });
});
