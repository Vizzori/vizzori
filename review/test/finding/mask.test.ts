import { expect, test } from "vitest";
import { startMask, withoutKeys } from "../../src/finding/clean/keys.ts";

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

  const [begin, , , end] = PEM.split("\n");
  expect(hidden.split("\n")).toEqual(["one", begin, CUT, CUT, end, "last"]);
});

test("ARCH-SINGLE-EGRESS: a key is hidden in every form a program writes it in", () => {
  const [begin = "", , , end = ""] = PEM.split("\n");
  const last = "Zx9Q==";

  for (const key of [
    [begin, "Proc-Type: 4,ENCRYPTED", "", LINE, LINE, last, end].join("\n"),
    `key: "${[begin, LINE, LINE, last, end].join("\\n")}"`,
    `"${begin}\\n" +\n  "${LINE}\\n" +\n  "${last}\\n" +\n  "${end}"`,
    // Somebody cut it off.
    [begin, LINE, LINE, last].join("\n"),
  ]) {
    const hidden = startMask().hide(key);
    expect(hidden).toContain(CUT);
    expect(hidden).not.toContain(LINE.slice(0, 12));
    expect(hidden).not.toContain(last);
    expect(hidden.split("\n")).toHaveLength(key.split("\n").length);
  }
});

test("ARCH-SINGLE-EGRESS: code between the two marks of a key stays, so nobody hides it from the review", () => {
  const code = [
    'const begin = "-----BEGIN PRIVATE KEY-----";',
    "await exec(request.body.command);",
    "else",
    "getSettingsOfTheWholeTeam",
    'const end = "-----END PRIVATE KEY-----";',
  ].join("\n");

  expect(startMask().hide(code)).toBe(code);
  expect(startMask().hideNamed(code)).toBe(code);
  expect(withoutKeys(code)).toContain("await exec(request.body.command);");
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

test.each([
  "-eyJ",
  "eyJabcdefgh-",
  "eyJabcdefgh.",
  ".eyJabcdefgh.eyJabcdefgh",
  "-sk-",
  "-ghp_",
  "SG.",
  "token",
  "token=",
  'token="',
  "token='",
  "token: ",
  "password\n",
  "name: password, value: ",
  "a://b:",
  "a://b:c@",
  "Bearer ",
  "Bearer a1",
  "-----BEGIN PRIVATE KEY-----",
  "-----BEGIN PRIVATE KEY-----\\n",
  "-----BEGIN PRIVATE KEY-----\n",
  "-----END PRIVATE KEY-----",
  "+",
  "/",
  "=",
  "a+",
  "a1",
  " ",
  "\\n",
  "-u a:",
  "mysql ",
  "\n  ",
])(
  "ARCH-SINGLE-EGRESS: a megabyte in one piece does not keep the program busy: %j",
  (piece) => {
    const long = `${piece.repeat(Math.ceil(1_000_000 / piece.length))}(`;
    // The work and not the clock: that one goes on while other programs have the processor.
    const before = process.cpuUsage();

    startMask().hide(long);
    withoutKeys(long);

    expect(process.cpuUsage(before).user).toBeLessThan(4_000_000);
  },
  30_000,
);

test("a large file is looked through quickly", () => {
  const code = 'const total = items.map((one) => one.price["net"]);\n';
  const long = "x".repeat(2_000_000);
  const started = performance.now();

  startMask().hide(code.repeat(60_000) + long);

  expect(performance.now() - started).toBeLessThan(5_000);
});
