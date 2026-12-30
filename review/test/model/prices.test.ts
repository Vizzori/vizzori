import { expect, test } from "vitest";
import { costOf } from "../../src/model/prices.ts";
import { MODELS } from "../reviewer/release.ts";

const priceOf = (model: string) => MODELS.priceOf(model);

const NONE = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };

test.each([
  ["input", 4_000_000],
  ["cacheWrite", 5_000_000],
  ["cacheRead", 200_000],
  ["output", 20_000_000],
])(
  "ARCH-RUN-LIMITS: a million tokens of %s cost %i millionths of a dollar",
  (kind, cost) => {
    const price = priceOf("claude-opus-5-5");
    if (price === undefined) throw new Error("no price");

    expect(costOf(price, { ...NONE, [kind]: 1_000_000 })).toBe(cost);
  },
);

test("a part of a millionth counts as a whole one, so no answer is free", () => {
  const price = priceOf("claude-opus-5-5");
  if (price === undefined) throw new Error("no price");

  expect(costOf(price, { ...NONE, cacheRead: 1 })).toBe(1);
  expect(costOf(price, NONE)).toBe(0);
});

test("a model that is not in the table has no price", () => {
  expect(priceOf("claude-unheard-of")).toBeUndefined();
  expect(priceOf("constructor")).toBeUndefined();
});
