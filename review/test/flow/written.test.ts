import { expect, test } from "vitest";
import type { Entry, Run } from "../../src/flow/journal.ts";
import { workedMs, type Span, type Timed } from "../../src/flow/written.ts";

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

/** The first core was last seen at 1300. The second one began at 8900 and wrote at 9000. */
const led = (now: number): readonly Span[] => [
  { from: 0, to: 1_300 },
  { from: 8_900, to: now },
];

test("ARCH-CORE-JOURNAL: neither the pause before another try nor the time without a core is time of the task", () => {
  expect(workedMs(JOURNAL, led(9_007))).toBe(40 + 300 + 107);
  expect(workedMs(JOURNAL.slice(0, 5), [{ from: 0, to: 900 }])).toBe(40);
});

test("ARCH-CORE-JOURNAL: a core that led and wrote nothing counts, too", () => {
  const between = { from: 2_000, to: 2_500 };
  const [first, last] = led(9_007);
  if (!first || !last) throw new Error("two cores");
  expect(workedMs(JOURNAL, [first, between, last])).toBe(40 + 300 + 500 + 107);
});

test("ARCH-CORE-JOURNAL: a run has only its own time", () => {
  const spans = led(9_007);
  expect(workedMs(JOURNAL, spans, run("a"))).toBe(30);
  expect(workedMs(JOURNAL, spans, run("b"))).toBe(30);
  expect(workedMs(JOURNAL, spans, run("c"))).toBe(300 + 107);
});
