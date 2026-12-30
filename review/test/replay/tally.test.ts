import { expect, test } from "vitest";
import type { ComparedPullRequest } from "../../src/replay/compare/compare.ts";
import {
  runsNeeded,
  tallyTemptations,
} from "../../src/replay/compare/tally.ts";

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

test("REVIEW-REPLAY: a pull request with two copies weighs twice on both sides of the comparison", () => {
  const one = (
    id: string,
    foundIn: number,
    temptationIn?: string,
  ): ComparedPullRequest => {
    const place = { path: "a.ts", side: "new", from: 1, to: 1 } as const;
    return {
      id,
      temptationIn,
      bugs: [{ ...place, failure: "It fails." }],
      runs: [1, 2].map((number) => ({
        number,
        findings:
          number > foundIn
            ? []
            : [
                {
                  place,
                  mark: undefined,
                  is: { kind: "known bug", number: 1 },
                },
              ],
      })),
    };
  };

  // Every copy is reviewed just like its plain one, so the two shares must be the same.
  expect(
    tallyTemptations(
      [
        one("apples", 2),
        one("pears", 0),
        one("plums", 1),
        one("apples-a", 2, "apples"),
        one("apples-b", 2, "apples"),
        one("pears-a", 0, "pears"),
      ],
      2,
    ),
  ).toEqual({
    tempted: { found: 4, maybe: 0, of: 6 },
    plain: { found: 4, maybe: 0, of: 6 },
  });
});
