import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { deskWith } from "./command.ts";

test("ARCH-RUN-RECORD: a review that is killed leaves what it cost until then", async () => {
  const desk = await deskWith([
    {
      kind: "answer",
      parts: [{ tool: "read_file", input: { path: "src/price.ts" } }],
      tokens: { input: 10_000, output: 500 },
    },
    { kind: "nothing", then: "silence" },
  ]);
  const { process: running, ended } = desk.start();
  await vi.waitFor(() => expect(desk.run.requests()).toHaveLength(2), 15_000);

  running.kill("SIGKILL");
  await ended;

  const [file = "", ...others] = readdirSync(desk.records);
  expect(others).toEqual([]);
  expect(file).toMatch(/\.json\.unfinished$/);
  const text = readFileSync(join(desk.records, file), "utf8");
  expect(JSON.parse(text)).toMatchObject({
    head: desk.repository.git("rev-parse", "my-branch"),
    attempts: [{ end: "answered", tokens: { input: 10_000, output: 500 } }],
    microDollars: expect.any(Number),
    // Nobody knows what the second request cost.
    costKnown: false,
  });
  expect(JSON.parse(text)).not.toMatchObject({ microDollars: 0 });
});
