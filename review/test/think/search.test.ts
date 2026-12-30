import { expect, test } from "vitest";
import { makeRepository, toolsAt } from "./repository.ts";

test("search finds text as it is written, and a regular expression when asked", async () => {
  const repository = makeRepository();
  repository.write({
    "a.ts": "a.b(c)\naxb(c)\n",
    "src/b.ts": "a.b(c)\n",
    "src-b.ts": "a.b(c)\n",
  });
  const call = await toolsAt(repository.folder, repository.commit());

  expect((await call("search", { pattern: "a.b(" })).text).toBe(
    "a.ts:1: a.b(c)\nsrc-b.ts:1: a.b(c)\nsrc/b.ts:1: a.b(c)",
  );
  expect(
    (await call("search", { pattern: "a.b\\(", regex: true, path: "a.ts" }))
      .text,
  ).toBe("a.ts:1: a.b(c)\na.ts:2: axb(c)");
  expect((await call("search", { pattern: "a.b(", path: "src/" })).text).toBe(
    "src/b.ts:1: a.b(c)",
  );
  expect((await call("search", { pattern: "--help" })).text).toBe(
    "Nothing found.",
  );
  expect(await call("search", { pattern: "a.b(", regex: true })).toEqual({
    ok: false,
    text: "The pattern is not a valid extended regular expression.",
  });
});

test("search finds words that are not English, in files named so", async () => {
  const repository = makeRepository();
  repository.write({ "docs/привіт.md": "Слово: їжак\n" });
  const call = await toolsAt(repository.folder, repository.commit());

  expect((await call("search", { pattern: "їжак" })).text).toBe(
    "docs/привіт.md:1: Слово: їжак",
  );
  expect((await call("read_file", { path: "docs/привіт.md" })).text).toContain(
    "їжак",
  );
});

test("search takes a path as it is written, not as a pattern", async () => {
  const repository = makeRepository();
  repository.write({
    "app/[id].ts": "one\n",
    "app/i.ts": "one\n",
    "*": "one\n",
  });
  const call = await toolsAt(repository.folder, repository.commit());

  expect(
    (await call("search", { pattern: "one", path: "app/[id].ts" })).text,
  ).toBe("app/[id].ts:1: one");
  expect((await call("search", { pattern: "one", path: "*" })).text).toBe(
    "*:1: one",
  );
});

test("search in a path that is not there is an error, not an empty answer", async () => {
  const repository = makeRepository();
  repository.write({ "a.ts": "one\n" });
  const call = await toolsAt(repository.folder, repository.commit());

  expect(await call("search", { pattern: "one", path: "scr" })).toEqual({
    ok: false,
    text: "There is no scr in this commit.",
  });
});

test("search shows the first matches and says that there are more", async () => {
  const repository = makeRepository();
  repository.write({
    "a.txt": "match\n".repeat(150),
    "wide.js": `${"x".repeat(1000)}needle\n`,
    "logo.png": Buffer.from("match\0match"),
  });
  const call = await toolsAt(repository.folder, repository.commit());

  const many = (await call("search", { pattern: "match" })).text.split("\n");
  const wide = await call("search", { pattern: "needle" });

  expect(many).toHaveLength(101);
  expect(many.at(-1)).toBe(
    "There are more matches. Narrow the pattern or give a path.",
  );
  expect(wide.text).toContain("wide.js:1: xxx");
  expect(wide.text).toContain("[706 more characters]");
});

test("ARCH-SINGLE-EGRESS: a search shows no more of a password than the file itself, when its name stands a line above", async () => {
  const repository = makeRepository();
  repository.write({
    "src/a.ts":
      'connect({\n  password:\n    "correct-horse-battery",\n  user: "correct" });\n',
    "deploy/b.yaml": "- name: DB_PASSWORD\n  value: correct-staple\n",
  });
  const call = await toolsAt(repository.folder, repository.commit());

  expect((await call("search", { pattern: "correct" })).text).toBe(
    [
      "deploy/b.yaml:2:   value: [looks like a key]",
      'src/a.ts:3:     "[looks like a key]",',
      'src/a.ts:4:   user: "correct" });',
    ].join("\n"),
  );
});

test("ARCH-SINGLE-EGRESS: a search names a line of a file that is too large to look through, and does not show it", async () => {
  const repository = makeRepository();
  repository.write({ "big.sql": `${"x\n".repeat(2_600_000)}needle\n` });
  const call = await toolsAt(repository.folder, repository.commit());

  expect((await call("search", { pattern: "needle" })).text).toMatch(
    /^big\.sql:2600001: \[not shown here: too much/,
  );
});
