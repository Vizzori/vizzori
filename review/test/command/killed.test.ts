import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { BRANCHES, deskWith, start } from "./command.ts";
import { PATIENCE_MS } from "../patience.ts";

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
  await vi.waitFor(
    () => expect(desk.run.requests()).toHaveLength(2),
    PATIENCE_MS,
  );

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

test("ARCH-RUN-RECORD: a record that cannot be written takes nothing of what the review cost along", async () => {
  const desk = await deskWith([
    {
      kind: "answer",
      parts: [{ tool: "read_file", input: { path: "src/price.ts" } }],
      tokens: { input: 10_000, output: 500 },
    },
    { kind: "nothing", then: "silence" },
  ]);
  const { process: running, ended } = start(["review", ...BRANCHES], {
    folder: desk.repository.folder,
    environment: desk.environment,
    hear: () => undefined,
  });
  await vi.waitFor(
    () => expect(desk.run.requests()).toHaveLength(2),
    PATIENCE_MS,
  );
  const [unfinished = ""] = readdirSync(desk.records);
  // Nothing can take the name of a folder, so the last step of writing the record fails.
  const inTheWay = join(desk.records, unfinished.replace(".unfinished", ""));
  mkdirSync(join(inTheWay, "something"), { recursive: true });

  running.send("stop");
  const { code, err } = await ended;

  expect(code).toBe(1);
  const note = join(desk.records, unfinished);
  expect(JSON.parse(readFileSync(note, "utf8"))).toMatchObject({
    attempts: [
      { end: "answered", tokens: { input: 10_000, output: 500 } },
      // The one that was stopped.
      expect.any(Object),
    ],
    costKnown: false,
  });
  expect(err).toContain(`What it cost is in ${note}`);
  expect(readdirSync(desk.records)).toHaveLength(2);
});
