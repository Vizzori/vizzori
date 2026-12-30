import { readdir, readFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import {
  importProblems,
  separationProblems,
  structureProblems,
  type Source,
} from "./checks.ts";
import { MAY_IMPORT, NEVER_TOGETHER } from "./parts.ts";

const SRC = fileURLToPath(new URL("../../src/", import.meta.url));

async function ourSources(): Promise<Source[]> {
  const names = await readdir(SRC, { recursive: true });
  const files = names.filter((name) => name.endsWith(".ts"));
  return Promise.all(
    files.map(async (path) => ({
      path: path.replaceAll(sep, "/"),
      text: await readFile(join(SRC, path), "utf8"),
    })),
  );
}

test("our code keeps the rules of structure and imports", async () => {
  const sources = await ourSources();

  expect(sources.map(({ path }) => path)).toContain("cli.ts");
  expect(structureProblems(sources)).toEqual([]);
  expect(importProblems(sources, MAY_IMPORT)).toEqual([]);
  expect(separationProblems(MAY_IMPORT, NEVER_TOGETHER)).toEqual([]);
});

const file = (path: string, text = ""): Source => ({ path, text });

test("a sixth file in a folder is found", () => {
  const six = ["a", "b", "c", "d", "e", "f"].map((name) =>
    file(`think/${name}.ts`),
  );

  expect(structureProblems(six)).toEqual(["think: 6 files, the limit is 5"]);
  expect(structureProblems(six.slice(1))).toEqual([]);
});

test("a name that fits anything is found", () => {
  const sources = [
    file("think/utils.ts"),
    file("think/run.ts", "export class ReviewManager {}"),
  ];

  expect(structureProblems(sources)).toEqual([
    "think/utils.ts: name the file after its subject",
    "think/run.ts: ReviewManager is a name that fits anything",
  ]);
});

test("an import the table does not allow is found", () => {
  const sources = [
    file("think/run.ts", 'import type { Key } from "../publish/key.ts";'),
    file(
      "publish/key.ts",
      'import { post } from "./post.ts";\nimport "node:fs";',
    ),
    file("publish/post.ts"),
  ];

  expect(importProblems(sources, { think: [], publish: [] })).toEqual([
    "think/run.ts: think may not import publish",
  ]);
  expect(importProblems(sources, { think: ["publish"], publish: [] })).toEqual(
    [],
  );
});

test("a part without a line in the table is found, and a line without a part", () => {
  expect(importProblems([file("think/run.ts")], { collect: [] })).toEqual([
    "think: not in the table of parts",
    "collect: in the table of parts, but not in src/",
  ]);
});

test("an import that is only known at run time is found", () => {
  const sources = [file("cli.ts", "const part = await import(name);")];

  expect(importProblems(sources, { cli: [] })).toEqual([
    "cli.ts: import() hides who uses what",
  ]);
});

test("think reaching publish through a third part is found", () => {
  const table = { think: ["finding"], finding: ["publish"], publish: [] };

  expect(separationProblems(table, NEVER_TOGETHER)).toEqual([
    "think reaches publish",
  ]);
});
