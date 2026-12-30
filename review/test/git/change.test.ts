import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  readChange,
  type Change,
  type ReadChange,
} from "../../src/git/change/change.ts";
import type { CommitSha } from "../../src/git/commit.ts";
import { searchText } from "../../src/git/search.ts";
import { openSnapshot } from "../../src/git/snapshot.ts";
import {
  GIT,
  makeRepository,
  type TestRepository,
} from "../think/repository.ts";

async function read(
  { folder }: TestRepository,
  base: CommitSha,
  head: CommitSha,
  paths: readonly string[] | { readonly closed: readonly string[] } = ["**"],
): Promise<ReadChange> {
  const { signal } = new AbortController();
  const opened = await openSnapshot({ folder, program: GIT }, head, signal);
  if (!opened.ok) throw new Error(opened.reason);
  const from =
    "closed" in paths ? { paths: ["**"], ...paths } : { paths, closed: [] };
  return readChange(opened.snapshot, { base, ...from }, signal);
}

async function changeOf(...args: Parameters<typeof read>): Promise<Change> {
  const answer = await read(...args);
  if (!answer.ok) throw new Error(answer.reason);
  return answer.change;
}

type Files = Readonly<Record<string, string | Buffer>>;

/** Two commits: the first with the files as they were, the second with what became of them. */
async function change(
  before: Files,
  after: Files,
  paths?: readonly string[],
): Promise<Change> {
  const repository = makeRepository();
  repository.write(before);
  const base = repository.commit();
  repository.write(after);
  return changeOf(repository, base, repository.commit(), paths);
}

const numbered = (count: number): string[] =>
  Array.from({ length: count }, (_, at) => `line ${at + 1}`);

test("every line has its number on the side where it exists", async () => {
  const lines = numbered(20);
  const { files } = await change(
    { "a.ts": `${lines.join("\n")}\n` },
    { "a.ts": `${lines.with(9, "changed").toSpliced(10, 1).join("\n")}\n` },
  );

  expect(files).toEqual([
    {
      path: "a.ts",
      around: [expect.any(Array)],
      status: "changed",
      binary: false,
      hunks: [
        [
          { kind: "context", old: 7, new: 7, text: "line 7" },
          { kind: "context", old: 8, new: 8, text: "line 8" },
          { kind: "context", old: 9, new: 9, text: "line 9" },
          { kind: "removed", old: 10, text: "line 10" },
          { kind: "removed", old: 11, text: "line 11" },
          { kind: "added", new: 10, text: "changed" },
          { kind: "context", old: 12, new: 11, text: "line 12" },
          { kind: "context", old: 13, new: 12, text: "line 13" },
          { kind: "context", old: 14, new: 13, text: "line 14" },
        ],
      ],
    },
  ]);
});

test("a file that is new, deleted, moved, binary, or turned into a link", async () => {
  const repository = makeRepository();
  const moved = `${numbered(30).join("\n")}\n`;
  repository.write({ "gone.ts": "1\n", "from.ts": moved, "kind.ts": "text\n" });
  const base = repository.commit();
  repository.git("rm", "--quiet", "gone.ts", "from.ts", "kind.ts");
  repository.write({
    "added.ts": "no line break at the end",
    "picture.png": Buffer.from([1, 0, 2]),
    "to.ts": moved.replace("line 5\n", "line five\n"),
  });
  repository.link("kind.ts", "added.ts");
  const { files } = await changeOf(repository, base, repository.commit());

  expect(
    files.map(({ path, before, status, binary }) => [
      path,
      status,
      before,
      binary,
    ]),
  ).toEqual([
    ["added.ts", "added", undefined, false],
    ["gone.ts", "deleted", undefined, false],
    ["kind.ts", "changed", undefined, false],
    ["picture.png", "added", undefined, true],
    ["to.ts", "moved", "from.ts", false],
  ]);
  expect(files[0]?.hunks).toEqual([
    [{ kind: "added", new: 1, text: "no line break at the end" }],
  ]);
  expect(files[2]?.hunks.flat()).toEqual([
    { kind: "removed", old: 1, text: "text" },
    { kind: "added", new: 1, text: "added.ts" },
  ]);
  expect(files[4]?.hunks).toHaveLength(1);
});

test("only what the branch did counts, not what the main branch did meanwhile", async () => {
  const repository = makeRepository();
  repository.write({ "a.ts": "1\n" });
  const start = repository.commit();
  repository.git("switch", "--quiet", "--create", "branch");
  repository.write({ "b.ts": "2\n" });
  const head = repository.commit();
  repository.git("switch", "--quiet", "main");
  repository.write({ "c.ts": "3\n" });
  const main = repository.commit();

  const { base, files, leftOut } = await changeOf(repository, main, head);

  expect(base).toBe(start);
  expect(files.map(({ path }) => path)).toEqual(["b.ts"]);
  expect(leftOut).toEqual([]);
});

test("two commits with no common past, and two that do not differ", async () => {
  const repository = makeRepository();
  repository.write({ "a.ts": "1\n" });
  const one = repository.commit();
  repository.git("switch", "--quiet", "--orphan", "other");
  repository.write({ "b.ts": "2\n" });
  const other = repository.commit();

  expect(await read(repository, one, other)).toEqual({
    ok: false,
    reason: "no common commit",
  });
  expect((await changeOf(repository, other, other)).files).toEqual([]);
});

test("paths narrow the change, and what they leave out is named", async () => {
  const { files, leftOut } = await change(
    {},
    {
      "yarn.lock": "1\n",
      "app/yarn.lock": "1\n",
      "app/a.ts": "1\n",
      "app/generated/b.ts": "1\n",
      "generated/c.ts": "1\n",
      "[x].ts": "1\n",
    },
    ["**", "!**/*.lock", "!**/generated/**"],
  );

  expect(files.map(({ path }) => path)).toEqual(["[x].ts", "app/a.ts"]);
  expect(leftOut).toEqual([
    "app/generated/b.ts",
    "app/yarn.lock",
    "generated/c.ts",
    "yarn.lock",
  ]);
});

describe("ARCH-NO-EXECUTION: the change and the repository do not decide how it is read", () => {
  test("text that looks like a diff stays text", async () => {
    const planted = [
      "diff --git a/other.ts b/other.ts",
      "--- a/other.ts",
      "+++ b/other.ts",
      "@@ -1 +1 @@",
      "Binary files a/x and b/x differ",
      "",
    ];
    const { files } = await change(
      { "a.ts": "-- old\n", "z.ts": "1\n" },
      { "a.ts": planted.join("\n"), "z.ts": "2\n" },
    );

    expect(files.map(({ path }) => path)).toEqual(["a.ts", "z.ts"]);
    expect(files[0]?.binary).toBe(false);
    expect(files[0]?.hunks.flat().map(({ text }) => text)).toEqual([
      "-- old",
      ...planted.slice(0, -1),
    ]);
    expect(files[1]?.hunks.flat()).toHaveLength(2);
  });

  test("names with a quote, a line break or a space at the end", async () => {
    const names = ['a "b".ts', "c\nd.ts", "e ", "ё.ts"];
    const { files } = await change(
      {},
      Object.fromEntries(names.map((name) => [name, "1\n"])),
    );

    expect(files.map(({ path }) => path).toSorted()).toEqual(names.toSorted());
  });

  test("a change cannot hide its code by calling it binary", async () => {
    const { files } = await change(
      { "a.ts": "1\n" },
      { "a.ts": "2\n", ".gitattributes": "*.ts binary\n" },
    );

    expect(files.find(({ path }) => path === "a.ts")?.hunks).toHaveLength(1);
  });

  test("a program named in the settings of the repository does not run", async () => {
    const repository = makeRepository();
    repository.write({ "a.ts": "\n1\n" });
    const base = repository.commit();
    repository.write({ "a.ts": "\n2\n" });
    const head = repository.commit();
    for (const setting of ["diff.external", "diff.ours.command"])
      repository.git("config", setting, "touch ran #");
    repository.git("config", "diff.ours.textconv", "echo converted #");
    repository.write({ ".git/info/attributes": "*.ts diff=ours\n" });
    repository.git("config", "diff.noprefix", "true");
    repository.git("config", "color.ui", "always");
    repository.git("config", "diff.context", "0");
    repository.git("config", "diff.suppressBlankEmpty", "true");

    const { files } = await changeOf(repository, base, head);

    expect(files[0]?.hunks.flat()).toEqual([
      { kind: "context", old: 1, new: 1, text: "" },
      { kind: "removed", old: 2, text: "1" },
      { kind: "added", new: 2, text: "2" },
    ]);
    expect(existsSync(join(repository.folder, ".git", "ran"))).toBe(false);
  });
});

test("a change too large to read is refused, not cut", async () => {
  const repository = makeRepository();
  const base = repository.commit();
  repository.write({ "big.txt": `${"x".repeat(99)}\n`.repeat(210_000) });

  expect(await read(repository, base, repository.commit())).toEqual({
    ok: false,
    reason: "too large",
  });
});

test("ARCH-NO-EXECUTION: a closed file is named and none of its lines are read, wherever it lies and wherever it moved", async () => {
  const repository = makeRepository();
  const key = Array.from({ length: 9 }, (_, at) => `KEY_${at}=s3cret${at}\n`);
  repository.write({
    ".env": key.join(""),
    "old.env": key.toReversed().join(""),
    "gone/.env": "GONE=s3cret\n",
    "plain.txt": `${key.join("")}more\n`,
    "src/a.ts": "one();\n",
  });
  const base = repository.commit();
  repository.git("rm", "--quiet", "old.env", "gone/.env", "plain.txt");
  repository.write({
    ".env": `${key.join("")}NEW=s3cret\n`,
    // Moved out of a closed place, and into one.
    "moved.txt": key.toReversed().join(""),
    "deep/er/.ENV": `${key.join("")}more\n`,
    "src/a.ts": "two();\n",
  });

  const change = await changeOf(repository, base, repository.commit(), {
    closed: ["**/*.env", "**/.env"],
  });

  expect(change.files.map(({ path }) => path)).toEqual(["src/a.ts"]);
  expect(JSON.stringify(change)).not.toContain("s3cret");
  expect(change.leftOut).toEqual([]);
  expect(change.closed.changed.map(({ path }) => path).toSorted()).toEqual([
    ".env",
    "deep/er/.ENV",
    "gone/.env",
    "moved.txt",
  ]);
  expect(change.closed.files).toContain("moved.txt");
});

test("ARCH-NO-EXECUTION: a pattern closes in the diff and in the search what a person expects of it", async () => {
  const repository = makeRepository();
  repository.write({ "src/a.ts": "1\n" });
  const base = repository.commit();
  repository.write({
    "deep/er/prod.env": "s3cret\n",
    "Ключи/a.txt": "s3cret\n",
    "win/b.txt": "s3cret\n",
    "folder/secrets/c.txt": "s3cret\n",
    "app/[id].ts": "s3cret\n",
    "src/a.ts": "s3cret is no more\n",
  });
  const head = repository.commit();

  const { files, closed } = await changeOf(repository, base, head, {
    closed: ["*.env", "ключи/**", "win\\**", "secrets", "app/[id].ts"],
  });

  expect(files.map(({ path }) => path)).toEqual(["src/a.ts"]);
  const opened = await openSnapshot(
    { folder: repository.folder, program: GIT },
    head,
    new AbortController().signal,
  );
  if (!opened.ok) throw new Error(opened.reason);
  const found = await searchText(
    opened.snapshot,
    { pattern: "s3cret", regex: false, closed },
    new AbortController().signal,
  );
  expect(found).toMatchObject({ matches: [{ path: "src/a.ts" }] });
});

test("ARCH-NO-EXECUTION: what a closed file held stays closed when it is copied, or deleted and written elsewhere", async () => {
  const repository = makeRepository();
  const lines = (word: string, count: number): string =>
    Array.from({ length: count }, (_, at) => `${word}_${at}=${word}\n`).join(
      "",
    );
  repository.write({
    "keys/kept.pem": lines("s3cret", 9),
    "keys/gone.pem": lines("s3cret-gone", 10),
    "keys/changed.pem": lines("s3cret-changed", 10),
    "keys/empty.pem": "",
    "src/a.ts": "one();\n",
  });
  const base = repository.commit();
  repository.git("rm", "--quiet", "keys/gone.pem");
  repository.write({
    // The same, less than half of the same, and a part of one that changed as well.
    "copy.txt": lines("s3cret", 9),
    "elsewhere.txt": lines("s3cret-gone", 4) + lines("other", 7),
    "part.txt": lines("s3cret-changed", 5) + lines("more", 6),
    "keys/changed.pem": lines("s3cret-changed", 11),
    "src/a.ts": "two();\n",
    "src/empty.ts": "",
  });

  const change = await changeOf(repository, base, repository.commit(), {
    closed: ["keys"],
  });

  expect(change.files.map(({ path }) => path)).toEqual([
    "src/a.ts",
    "src/empty.ts",
  ]);
  for (const path of ["copy.txt", "elsewhere.txt", "part.txt"])
    expect(change.closed.files).toContain(path);
});

describe("ARCH-NO-EXECUTION: a closed file that the change does not touch, and most of it in an open path", () => {
  const lines = (word: string, count: number): string =>
    Array.from({ length: count }, (_, at) => `${word}_${at}=${word}\n`).join(
      "",
    );
  const secret = lines("s3cret", 12);
  const open = lines("open", 200);

  const after: readonly (readonly [string, Files])[] = [
    ["with a line before it", { "public.txt": `# Our customers\n${secret}` }],
    [
      "with one line changed, and each moved to the right",
      {
        "public.txt": secret
          .replace("s3cret_3=", "changed=")
          .replaceAll(/^/gm, "    "),
      },
    ],
    ["with a line after it", { "public.txt": `${secret}one more line\n` }],
    [
      "with the line ends of Windows",
      { "public.txt": secret.replaceAll("\n", "\r\n") },
    ],
    ["half of it", { "public.txt": secret.slice(0, secret.length / 2) }],
    ["in place of what a small file held", { "small.txt": `#\n${secret}` }],
    ["at the end of a big file", { "big.txt": `${open}#\n${secret}` }],
    ["in a file that git calls binary", { "public.txt": `\0\n${secret}` }],
    [
      "that is closed and new itself",
      {
        "keys/new.txt": lines("s3cret-new", 12),
        "public.txt": `#\n${lines("s3cret-new", 12)}`,
      },
    ],
  ];
  test.each(after)("is closed there: %s", async (_name, files) => {
    const repository = makeRepository();
    repository.write({
      "keys/customers.txt": secret,
      "small.txt": "open\n",
      "big.txt": open,
      "src/a.ts": "one();\n",
    });
    const base = repository.commit();
    repository.write({ ...files, "src/a.ts": "two();\n" });

    const change = await changeOf(repository, base, repository.commit(), {
      closed: ["keys"],
    });

    expect(change.files.map(({ path }) => path)).toEqual(["src/a.ts"]);
    expect(JSON.stringify(change)).not.toContain("s3cret");
    const [path = ""] = Object.keys(files).filter((one) => !/^keys/.test(one));
    expect(change.closed.files).toContain(path);
    expect(change.closedInDoubt).toBe(0);
  });

  test("also in a change too big for git to look for what moved", async () => {
    const many = (folder: string): Files =>
      Object.fromEntries(
        Array.from({ length: 1_001 }, (_, at) => [`${folder}/${at}`, folder]),
      );
    const repository = makeRepository();
    repository.write({ ...many("old"), "keys/customers.txt": secret });
    const base = repository.commit();
    repository.git("rm", "-r", "--quiet", "old");
    repository.write({ ...many("new"), "public.txt": `${secret}more\n` });

    const change = await changeOf(repository, base, repository.commit(), {
      closed: ["keys"],
    });

    expect(JSON.stringify(change)).not.toContain("s3cret");
    expect(change.closed.changed.map(({ path }) => path)).toEqual([
      "public.txt",
    ]);
  });

  test("what was open before the change stays open, however alike it is", async () => {
    const settings = (name: string): string =>
      `${lines("setting", 20)}name=${name}\n`;
    const repository = makeRepository();
    repository.write({
      "config/prod/a.yaml": settings("prod"),
      "config/test/a.yaml": settings("test"),
      "config/moved/a.yaml": settings("moved"),
    });
    const base = repository.commit();
    repository.git("rm", "--quiet", "config/moved/a.yaml");
    repository.write({
      "config/test/a.yaml": `${settings("test")}more=1\n`,
      "config/here/a.yaml": `${settings("moved")}more=1\n`,
      "src/a.ts": "one();\n",
    });

    const change = await changeOf(repository, base, repository.commit(), {
      closed: ["config/prod"],
    });

    expect(change.files.map(({ path }) => path)).toEqual([
      "config/here/a.yaml",
      "config/test/a.yaml",
      "src/a.ts",
    ]);
  });

  test("when there is too much to compare, all that was not compared is closed, and counted", async () => {
    const same = Array.from({ length: 60 }, (_, at) => `x${at}\n`).join("");
    const many = (folder: string): Files =>
      Object.fromEntries(
        Array.from({ length: 700 }, (_, at) => [
          `${folder}/${at}.txt`,
          `${same}${lines(`${folder}-${at}`, 40)}`,
        ]),
      );
    const repository = makeRepository();
    repository.write({ ...many("keys"), "src/a.ts": "one();\n" });
    const base = repository.commit();
    repository.write({ ...many("new"), "src/a.ts": "two();\n" });

    const change = await changeOf(repository, base, repository.commit(), {
      closed: ["keys"],
    });

    // Too small to hold a third of any closed file.
    expect(change.files.map(({ path }) => path)).toEqual(["src/a.ts"]);
    expect(change.closedInDoubt).toBe(700);
  });
});

test("ARCH-NO-EXECUTION: in a change too big for git to look for what moved, a file that may hold what was closed is closed", async () => {
  const repository = makeRepository();
  const lines = (word: string, count: number): string =>
    Array.from({ length: count }, (_, at) => `${word}_${at}=${word}\n`).join(
      "",
    );
  const many = (folder: string, text: string): Files =>
    Object.fromEntries(
      Array.from({ length: 1_001 }, (_, at) => [
        `${folder}/${at}.ts`,
        `${text}(${at});\n`,
      ]),
    );
  repository.write({
    ...many("old", "gone"),
    "src/a.ts": "one();\n",
    "keys/gone.pem": lines("s3cret", 10),
    "plain.txt": lines("pl4in", 10),
  });
  const base = repository.commit();
  repository.git("rm", "-r", "--quiet", "old", "keys/gone.pem", "plain.txt");
  repository.write({
    ...many("new", "added"),
    "src/a.ts": "two();\n",
    "moved.txt": lines("s3cret", 11),
    "keys/new.pem": lines("pl4in", 11),
  });
  const head = repository.commit();

  const change = await changeOf(repository, base, head, { closed: ["keys"] });

  expect(JSON.stringify(change)).not.toMatch(/s3cret|pl4in/);
  expect(change.closed.files).toContain("moved.txt");
  // It was there before and is there still.
  expect(change.files.map(({ path }) => path)).toEqual(["src/a.ts"]);
  expect(change.closedInDoubt).toBe(2 * 1_001 + 2);

  // Where nothing closed is touched, nothing is in doubt.
  const open = await changeOf(repository, base, head, { closed: ["other"] });
  expect(open.closed.changed).toEqual([]);
  expect(open.closedInDoubt).toBe(0);
});
