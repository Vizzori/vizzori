import { expect, test } from "vitest";
import { closing, patternOf } from "../../src/git/change/patterns.ts";

function closes(pattern: string, path: string): boolean {
  const read = patternOf(pattern);
  if (read === undefined) throw new Error(`${pattern} is refused`);
  return closing([read])(path);
}

test.each([
  // Without a slash it is a name in any folder, and a folder is closed with all that is in it.
  ["*.env", "a/b/prod.env"],
  ["*.env", ".env"],
  ["secrets", "app/secrets/key.txt"],
  ["secrets/", "app/secrets/key.txt"],
  ["*.d", "etc/conf.d/deep/er.txt"],
  // With one it begins at the root.
  ["customers/**", "customers/acme/a.ts"],
  ["customers", "customers"],
  ["/build", "build/x"],
  ["/**", "a/b"],
  ["**", "a/b"],
  ["a/**/b.ts", "a/b.ts"],
  ["a/**/b.ts", "a/x/y/b.ts"],
  ["**/.aws/credentials", ".aws/credentials"],
  ["src/*/x?.ts", "src/a/x1.ts"],
  ["src/**.pem", "src/a/b/c.pem"],
  // As it is written on Windows.
  ["win\\**", "win/a/b.txt"],
  ["win\\sub\\*.txt", "win/sub/a.txt"],
  // In every alphabet, and however a letter is put together.
  ["ключи/**", "Ключи/a.txt"],
  ["CAFÉ/**", "cafe\u0301/a.txt"],
  ["ΟΔΟΣ", "οδος/a.txt"],
  ["*.PeM", "a.pEm"],
  ["key[0-9].txt", "a/KEY7.txt"],
  ["key[a-c].txt", "keyB.txt"],
  ["key[!0-9].txt", "keyx.txt"],
  ["app/[id].ts", "app/[id].ts"],
  ["app/[id].ts", "app/d.ts"],
])("RULES-REVIEWERS: the pattern %s closes %s", (pattern, path) => {
  expect(closes(pattern, path)).toBe(true);
});

test.each([
  ["*.env", "a/env"],
  ["*.env", "prod.environment"],
  ["/build", "a/build/x"],
  ["a/b", "x/a/b"],
  ["src/*.ts", "src/a/b.ts"],
  ["src/x?.ts", "src/x/.ts"],
  ["customers/**", "customers.ts"],
  ["key[!0-9].txt", "key7.txt"],
  ["a.b", "axb"],
])("RULES-REVIEWERS: the pattern %s does not close %s", (pattern, path) => {
  expect(closes(pattern, path)).toBe(false);
});

test.each([
  "",
  "!a",
  " a",
  "a ",
  "a\nb",
  "a//b",
  "./a",
  "../a",
  "a/../b",
  "~/keys",
  "C:\\keys",
  "*.{pem,key}",
  "a[",
  "a[]",
  "a[[:digit:]]",
  "/",
])(
  "RULES-REVIEWERS: %j is no pattern, so nobody believes that it closes something",
  (pattern) => {
    expect(patternOf(pattern)).toBeUndefined();
  },
);

test("RULES-REVIEWERS: no path and no pattern keeps the search busy", () => {
  const before = process.cpuUsage();

  closes(`${"*a".repeat(200)}b`, "a".repeat(4_000));
  closes(`${"**/a/".repeat(100)}b`, "a/".repeat(2_000));

  expect(process.cpuUsage(before).user).toBeLessThan(2_000_000);
});
