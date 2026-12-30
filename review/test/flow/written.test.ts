import { expect, test } from "vitest";
import type { Entry, Run } from "../../src/flow/journal.ts";
import { workedMs, type Timed } from "../../src/flow/written.ts";

const run = (item: string): Run => ({ step: "look", item, number: 1 });
const planned = (item: string): Entry => ({
  kind: "planned",
  run: run(item),
  from: [],
  because: "flow",
  limit: { microDollars: 1, timeMs: 1 },
});
const ended = (item: string): Entry => ({
  kind: "ended",
  run: run(item),
  outcome: { status: "ok", microDollars: 1 },
});

const JOURNAL: readonly Timed[] = [
  { at: 0, core: "1", entry: planned("a") },
  { at: 10, core: "1", entry: planned("b") },
  { at: 30, core: "1", entry: ended("a") },
  { at: 40, core: "1", entry: ended("b") },
  { at: 45, core: "1", entry: { kind: "waits", next: 2, pauseMs: 600 } },
  { at: 1_000, core: "1", entry: { kind: "another try", number: 2 } },
  { at: 1_000, core: "1", entry: planned("c") },
  // Nobody led in between.
  { at: 9_000, core: "2", entry: { kind: "too late", run: run("a") } },
];

test("ARCH-CORE-JOURNAL: neither the pause before another try nor the time without a core is time of the task", () => {
  expect(workedMs(JOURNAL, { at: 9_007, core: "2" })).toBe(40 + 7);
  expect(workedMs(JOURNAL, { at: 9_100, core: "3" })).toBe(40);
  expect(workedMs(JOURNAL.slice(0, 5), { at: 900, core: "1" })).toBe(40);
});

test("ARCH-CORE-JOURNAL: a run has only its own time", () => {
  const now = { at: 9_007, core: "2" };
  expect(workedMs(JOURNAL, now, run("a"))).toBe(30);
  expect(workedMs(JOURNAL, now, run("b"))).toBe(30);
  expect(workedMs(JOURNAL, now, run("c"))).toBe(7);
});
