import { inspect } from "node:util";
import { expect, test } from "vitest";
import { Key } from "../../src/access/access.ts";
import { readModelAddress } from "../../src/model/address.ts";

const URL_ONLY = { VIZZORI_MODEL_URL: "http://127.0.0.1:4010/runs/1" };

test("ARCH-SINGLE-EGRESS: the address and the token come from the environment", () => {
  const read = readModelAddress({
    ...URL_ONLY,
    VIZZORI_MODEL_TOKEN: "secret-pass",
  });

  expect(read).toMatchObject({
    ok: true,
    address: { url: "http://127.0.0.1:4010/runs/1" },
  });
  expect(read.ok && read.address.key.reveal()).toBe("secret-pass");
});

const KEY = { VIZZORI_MODEL_TOKEN: "secret-pass" };

type Environment = Parameters<typeof readModelAddress>[0];
const wrong: readonly (readonly [string, Environment, string])[] = [
  ["no address", KEY, "VIZZORI_MODEL_URL"],
  ["no token", URL_ONLY, "VIZZORI_MODEL_TOKEN"],
  [
    "an empty token",
    { ...URL_ONLY, VIZZORI_MODEL_TOKEN: "" },
    "VIZZORI_MODEL_TOKEN",
  ],
  [
    "a token with a line break",
    { ...URL_ONLY, VIZZORI_MODEL_TOKEN: "secret-pass\n" },
    "VIZZORI_MODEL_TOKEN",
  ],
  [
    "an address without http",
    { ...KEY, VIZZORI_MODEL_URL: "sluice:8080" },
    "VIZZORI_MODEL_URL",
  ],
  [
    "a file",
    { ...KEY, VIZZORI_MODEL_URL: "file:///etc/passwd" },
    "VIZZORI_MODEL_URL",
  ],
  [
    "a password in the address",
    { ...KEY, VIZZORI_MODEL_URL: "https://me:secret-pass@example.com" },
    "VIZZORI_MODEL_URL",
  ],
  [
    "a query in the address",
    { ...KEY, VIZZORI_MODEL_URL: "https://example.com/?key=secret-pass" },
    "VIZZORI_MODEL_URL",
  ],
];
test.each(wrong)(
  "%s: the variable is named, and its value is not shown",
  (_name, environment, variable) => {
    const read = readModelAddress(environment);

    expect(read.ok).toBe(false);
    expect(JSON.stringify(read)).toContain(variable);
    expect(JSON.stringify(read)).not.toContain("secret-pass");
  },
);

test("ARCH-KEYS-SPLIT: a key prints as [key] wherever it ends up", () => {
  const run = { address: { key: new Key("secret-pass") } };

  for (const printed of [
    String(run.address.key),
    JSON.stringify(run),
    inspect(run, { depth: 9, showHidden: true }),
  ]) {
    expect(printed).toContain("[key]");
    expect(printed).not.toContain("secret-pass");
  }
});
