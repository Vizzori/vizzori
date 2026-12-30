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

test.each([
  "https://sluice.example.com",
  "http://localhost:4010",
  "http://127.1:4010",
  "http://[::1]:4010",
])("%s is safe on its way", (url) => {
  expect(readModelAddress({ ...KEY, VIZZORI_MODEL_URL: url }).ok).toBe(true);
});

test.each([
  "http://sluice.example.com",
  "http://localhost.example.com",
  // Some computers ask a server in the network for such a name.
  "http://sluice.localhost",
  // Node.js would hand it to a proxy, and has no way to except a range.
  "http://127.0.0.2:4010",
  "http://127.0.0.1.example.com",
  "http://10.0.0.7:4010",
])("%s can be read on the way, so a person has to allow it", (url) => {
  const environment = { ...KEY, VIZZORI_MODEL_URL: url };

  expect(readModelAddress(environment)).toMatchObject({
    ok: false,
    problem: expect.stringContaining("VIZZORI_ALLOW_HTTP=1"),
  });
  expect(readModelAddress({ ...environment, VIZZORI_ALLOW_HTTP: "1" }).ok).toBe(
    true,
  );
});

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
