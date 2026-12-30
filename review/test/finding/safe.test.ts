import { expect, test } from "vitest";
import { SafeText } from "../../src/finding/clean/safe.ts";

/** What a host gets, without the line of ours and the marks around the quotation. */
function quoted(...texts: readonly string[]): string {
  const quoted = texts.map((untrusted) => [{ untrusted }]);
  const lines = SafeText.composing([{ ours: "ours" }, { quoted }], {
    most: 60_000,
    width: Infinity,
  })
    .reveal()
    .split("\n");
  expect(lines.slice(0, 2)).toEqual(["ours", ""]);
  return lines.slice(3, -1).join("\n");
}

const CUT = "[looks like a key]";
const NOTE = "[The rest is in the record.]";

/** Put together here, so that no scanner takes this file for a leak. */
const random = (length: number): string =>
  "a7Bq2Zx9Lm4Rt8Wc1Ky6Pd3Vn5Hs0Gf".repeat(4).slice(0, length);
const pem = (what: string, body: string): string =>
  [`-----BEGIN ${what}-----`, body, `-----END ${what}-----`].join("\n");

const keys: readonly (readonly [string, string])[] = [
  ["GitHub, classic", `ghp_${random(36)}`],
  ["GitHub, fine-grained", `github_pat_${random(22)}_${random(59)}`],
  ["GitHub, of an app", `ghs_12345_eyJ${random(20)}.eyJ${random(30)}.x-_y`],
  ["GitLab, of a person", `glpat-${random(20)}`],
  ["GitLab, with dots", `glpat-${random(27)}.01.${random(9)}`],
  ["GitLab, of a runner", `glrtr-${random(20)}`],
  ["GitLab, a session", `_gitlab_session=${"abcdef".repeat(5)}`],
  ["Anthropic", `sk-ant-api03-${random(40)}-${random(40)}`],
  ["a model provider", `sk-proj-${random(48)}`],
  ["AWS", `AKIA${"ABCD2345".repeat(2)}`],
  ["Google", `AIza${random(35)}`],
  ["Slack", `xoxb-${"1234567890-".repeat(2)}${random(24)}`],
  ["Stripe", `sk_live_${random(24)}`],
  ["npm", `npm_${random(36)}`],
  ["a token in three parts", `eyJ${random(20)}.eyJ${random(30)}.${random(43)}`],
  ["a private key", pem("RSA PRIVATE KEY", "abcd\nefgh")],
  [
    "a private key on one line",
    pem("PRIVATE KEY", "abcd").replace(/\n/g, "\\n"),
  ],
  [
    "a private key without an end",
    `-----BEGIN PRIVATE KEY-----\n${"Abcd".repeat(16)}`,
  ],
  ["no known kind", random(32)],
  ["hexadecimal", "3f9a1c7e5b2d8f604a6c9e1b7d3f5a28"],
];

test.each(keys)("REVIEW-UNTRUSTED: a key is cut out, %s", (_what, key) => {
  expect(quoted(`It logs ${key} on each call.`)).toBe(
    `It logs ${CUT} on each call.`,
  );
});

const named: readonly (readonly [string, string])[] = [
  ['password = "correcthorse"', `password = "${CUT}"`],
  ["DB_PASSWORD: 'correcthorse'", `DB_PASSWORD: '${CUT}'`],
  ['{"apiKey": "correcthorse"}', `{"apiKey": "${CUT}"}`],
  ['if (token === "correcthorse")', `if (token === "${CUT}")`],
  ["AWS_SECRET_ACCESS_KEY=abcdefgh1jkl/mnop", `AWS_SECRET_ACCESS_KEY=${CUT}`],
  ["export API_KEY=abcdefgh1jkl", `export API_KEY=${CUT}`],
  ["Authorization: Bearer abcdefgh1jkl", `Authorization: Bearer ${CUT}`],
  ["authorization: basic YWJjOmRlZjE=", `authorization: basic ${CUT}`],
  [
    "postgres://shop:correcthorse@db:5432/till",
    `postgres://shop:${CUT}@·db:5432/till`,
  ],
];

test.each(named)("REVIEW-UNTRUSTED: a secret is cut out, %s", (text, safe) => {
  expect(quoted(text)).toBe(safe);
});

/** Findings are about such things all the time. */
const harmless: readonly string[] = [
  "token = request.headers.authorization is read before it is checked.",
  "password = readPassword(user1) can be undefined.",
  "token = base64Decode2(header) can throw.",
  "The token: it may be null. A secret must not be empty.",
  "const secret = config.secrets.primary2;",
  "Basic authentication and a bearer of bad news.",
  "The task-runner-configuration-for-node-24 is read twice.",
  "src/billing/invoices/2026/monthlyReportGenerator2.test.ts:12-40",
  "getUserAccountByEmailAndTenantIdOrThrow returns nothing.",
  "550e8400-e29b-41d4-a716-446655440000 is the id of an order.",
  "https://example.com/a?b=c and http://localhost:3000/a@2",
  "It adds 12345678901234567890123 to 0.",
  "ops@example.com gets it, and so does a@b.",
  "-----BEGIN CERTIFICATE-----",
];

test.each(harmless)("what is no key stays: %s", (text) => {
  expect(quoted(text)).toBe(text);
});

test("REVIEW-UNTRUSTED: nobody is called and nothing is ordered", () => {
  expect(
    quoted(
      "/approve",
      "  /merge now\r/close\r\n/lgtm",
      "@somebody look, (@shop/admins) too",
      "@dependabot merge",
      "a / b, and src/a.ts",
    ),
  ).toBe(
    [
      "· /approve",
      "  · /merge now\n· /close\n· /lgtm",
      "@·somebody look, (@·shop/admins) too",
      "@·dependabot merge",
      "a / b, and src/a.ts",
    ].join("\n\n"),
  );
});

test("REVIEW-UNTRUSTED: what nobody sees is shown", () => {
  expect(quoted("a\u202Eb\u200Bc\u0007")).toBe("a[U+202E]b[U+200B]c[U+0007]");
});

test("the beginning of a key hides nothing that comes after it", () => {
  const begin = "-----BEGIN PRIVATE KEY-----";

  expect(
    quoted(`${begin} is logged.`, "The next one.", pem("PRIVATE KEY", "abcd")),
  ).toBe([`${CUT} is logged.`, "The next one.", CUT].join("\n\n"));
});

test("a key is cut out before the text is shortened, so no half of it stays", () => {
  const key = `ghp_${random(36)}`;
  const text = `${"x ".repeat(20)}${key} and ${"more ".repeat(20)}`;

  // From before the key to behind it. The note takes a part of the room.
  for (let most = 41; most < 66 + NOTE.length; most++) {
    const safe = SafeText.composing([{ quoted: [[{ untrusted: text }]] }], {
      most,
      width: Infinity,
    });
    expect(safe.reveal()).not.toContain("ghp_");
    expect(safe.reveal()).toContain(NOTE);
  }
});

/** What is between the marks of the quotation. */
function fitted(
  paragraphs: readonly (readonly string[])[],
  most: number,
): string {
  const quoted = paragraphs.map((parts) =>
    parts.map((untrusted) => ({ untrusted })),
  );
  return SafeText.composing([{ quoted }], { most, width: Infinity })
    .reveal()
    .split("\n")
    .slice(1, -1)
    .join("\n");
}

test("REVIEW-MESSAGE: only long texts are cut, and each says so in its place", () => {
  const long = (letter: string): string => `   ${`${letter} `.repeat(500)}`;

  const text = fitted(
    [
      ["Two findings."],
      ["1. a.ts:1", long("x"), "   Fails with: zero."],
      ["2. b.ts:2", long("y"), "   Fails with: one."],
      ["The model, the price."],
    ],
    400,
  );

  expect(text.length).toBeLessThanOrEqual(400);
  expect(text.replace(/(?:[xy] )+[xy]?/g, "…")).toBe(
    [
      "Two findings.",
      "",
      `1. a.ts:1\n   …\n   ${NOTE}\n   Fails with: zero.`,
      "",
      `2. b.ts:2\n   …\n   ${NOTE}\n   Fails with: one.`,
      "",
      "The model, the price.",
    ].join("\n"),
  );
  // Both long ones get as much.
  expect(text.split("x").length).toBe(text.split("y").length);
});

test.each([4, 32, 80, 200])(
  "REVIEW-MESSAGE: what is measured is what is sent, with an indent of %i",
  (indent) => {
    const untrusted = `x\n${" ".repeat(indent)}${"/a bc ".repeat(12_000)}`;

    const text = SafeText.composing([{ quoted: [[{ untrusted }]] }], {
      most: 59_000,
      width: 90,
    }).reveal();

    expect(text.length).toBeLessThanOrEqual(59_000 + "```text\n\n```".length);
    expect(text.length).toBeGreaterThan(58_000);
    expect(text).toContain(NOTE);
  },
);

test("what fits is not cut, up to the last character", () => {
  const texts = [["one", "two"], ["three"]];
  const whole = "one\ntwo\n\nthree";

  expect(fitted(texts, whole.length)).toBe(whole);
  expect(fitted(texts, whole.length - 1)).not.toBe(whole);
});

test("REVIEW-MESSAGE: with more texts than there is room for, a host still takes the message", () => {
  const many = Array.from({ length: 300 }, (_, at) => [`${at}. a.ts`, "why"]);

  const text = fitted(many, 1_000);

  expect(text.length).toBeLessThanOrEqual(1_000);
  expect(text.endsWith(NOTE)).toBe(true);
});

test("REVIEW-UNTRUSTED: a key that goes from one text to the next is cut out", () => {
  const [begin = "", ...rest] = pem("PRIVATE KEY", "abcd\nefgh").split("\n");

  expect(fitted([[`It has ${begin}`, rest.join("\n")]], 1_000)).toBe(
    `It has ${CUT}`,
  );
});

test("a text made to be slow is not slow", () => {
  const size = 200_000;
  const texts = [
    "a",
    "sk-",
    "ghp_",
    "eyJa.",
    "a:",
    "://",
    "a://b:",
    "token",
    "token = ",
    'token="',
    "Bearer ",
    "-----BEGIN PRIVATE KEY-----",
    "-----BEGIN ",
    "\\n",
    "@",
    "/",
    "\n ",
    "`",
    "` ",
    "token1=",
  ].map((piece) => `${piece.repeat(Math.ceil(size / piece.length))}(`);

  const slow = texts.filter((text) => {
    // The work and not the clock: that one goes on while other programs have the processor.
    const before = process.cpuUsage();
    quoted(text);
    return process.cpuUsage(before).user > 1_500_000;
  });

  expect(slow.map((text) => text.slice(0, 30))).toEqual([]);
});
