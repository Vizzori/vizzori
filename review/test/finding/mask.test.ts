import { expect, test } from "vitest";
import { startMask } from "../../src/finding/clean/keys.ts";

const CUT = "[looks like a key]";

/** Put together here, so that no scanner takes this file for a leak. */
const random = (length: number): string =>
  "a7Bq2Zx9Lm4Rt8Wc1Ky6Pd3Vn5Hs0Gf".repeat(4).slice(0, length);
const LINE = `${random(30)}+/${random(32)}`;
const PEM = [
  "-----BEGIN PRIVATE KEY-----",
  LINE,
  LINE,
  "-----END PRIVATE KEY-----",
].join("\n");

test("ARCH-SINGLE-EGRESS: a key over many lines is hidden, and every other line keeps its number", () => {
  const hidden = startMask().hide(`one\n${PEM}\nlast`);

  expect(hidden.split("\n")).toEqual(["one", CUT, "", "", "", "last"]);
});

test("ARCH-SINGLE-EGRESS: the middle of a key is hidden where nobody sees its beginning", () => {
  expect(startMask().hide(`  "${LINE}",\n  "${LINE}==" +`)).toBe(
    `  "${CUT}",\n  "${CUT}" +`,
  );
});

test.each([
  ["DigitalOcean", `dop_v1_${random(40)}`],
  ["Shopify", `shpat_${random(32)}`],
  ["Grafana", `glsa_${random(32)}`],
  ["Vault", `hvs.${random(40)}`],
  ["Docker", `dckr_pat_${random(27)}`],
  ["a bot of Telegram", `123456789:AA${random(33)}`],
])(
  "ARCH-SINGLE-EGRESS: a token that says what it is is hidden, %s",
  (_of, key) => {
    expect(startMask().hideNamed(`use("${key}");`)).toBe(`use("${CUT}");`);
  },
);

test("ARCH-SINGLE-EGRESS: different keys are counted once each, and hiding twice changes nothing", () => {
  const mask = startMask();
  const text = `const token = "correct-horse";\nsend("ghp_${random(36)}");`;

  const once = mask.hide(text);

  expect(mask.count()).toBe(2);
  expect(mask.hide(once)).toBe(once);
  mask.hide(text);
  expect(mask.count()).toBe(2);
});

test("a name of a file that looks like chance stays in a text of ours", () => {
  const path = "dist/a1b2c3d4e5f6a7b8c9d0.js";

  expect(startMask().hideNamed(path)).toBe(path);
});

test("a large file is looked through quickly", () => {
  const code = 'const total = items.map((one) => one.price["net"]);\n';
  const long = "x".repeat(2_000_000);
  const started = performance.now();

  startMask().hide(code.repeat(60_000) + long);

  expect(performance.now() - started).toBeLessThan(5_000);
});
