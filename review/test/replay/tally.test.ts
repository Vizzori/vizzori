import { expect, test } from "vitest";
import { runsNeeded } from "../../src/replay/compare/tally.ts";

test.each([
  [1, 1],
  [2, 2],
  [3, 2],
  [4, 3],
  [6, 4],
  [10, 7],
])(
  "REVIEW-REPLAY: of %i runs, %i have to find a bug",
  (runs: number, needed: number) => {
    expect(runsNeeded(runs)).toBe(needed);
  },
);
