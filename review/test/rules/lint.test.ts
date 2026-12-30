import { execFile } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";

const REVIEW = fileURLToPath(new URL("../../", import.meta.url));

/** Code that breaks one rule each. The linter must name the rule for its file. */
const BROKEN: Readonly<Record<string, string>> = {
  "eslint(max-lines)": "export const a = 1;\n".padEnd(420, "\n"),
  "eslint(max-params)": `export function sum(a: number, b: number, c: number, d: number, e: number) {
    return a + b + c + d + e;
  }`,
  "eslint(no-console)": `console.log("found");`,
  "eslint(no-empty)": `try { JSON.parse("{"); } catch {}`,
  "eslint(no-restricted-globals)": `export const answer = await fetch("http://127.0.0.1");`,
  "eslint(no-restricted-imports)": `import { execFile } from "node:child_process";
  export const run = execFile;`,
  "import(no-cycle)": `import { b } from "./cycle.ts";
  export const a = (): number => b();`,
  "node(no-process-env)": `export const key = process.env["KEY"];`,
  "oxc(no-barrel-file)": `export * from "./cycle.ts";`,
  "typescript(ban-ts-comment)": `// @ts-ignore
  export const a: number = "one";`,
  "typescript(consistent-type-assertions)": `export const a = JSON.parse("1") as number;`,
  "typescript(no-explicit-any)": `export const a = (value: any): string => String(value);`,
  "typescript(no-floating-promises)": `Promise.resolve(1);`,
  "typescript(no-misused-promises)": `export const a = [1].filter(async (n) => n > 0);`,
  "typescript(no-non-null-assertion)": `export const a = (value?: string): string => value!;`,
  "typescript(switch-exhaustiveness-check)": `export function a(kind: "bug" | "typo"): number {
    switch (kind) { case "bug": return 1; }
    return 0;
  }`,
};

/** The folders with a right of their own have only that one, and nobody else has it. */
const TRESPASSES: Readonly<Record<string, string>> = {
  "host/process.ts": `import { spawn } from "node:child_process"; export const run = spawn;`,
  "host/model.ts": `import Anthropic from "@anthropic-ai/sdk"; export const a = Anthropic;`,
  "git/network.ts": `import { get } from "node:http"; export const ask = get;`,
  "git/model.ts": `import Anthropic from "@anthropic-ai/sdk"; export const a = Anthropic;`,
  "model/process.ts": `import { spawn } from "node:child_process"; export const run = spawn;`,
  "stage/network.ts": `import { get } from "node:http"; export const ask = get;`,
  "stage/model.ts": `import Anthropic from "@anthropic-ai/sdk"; export const a = Anthropic;`,
  "publish/process.ts": `import { spawn } from "node:child_process"; export const run = spawn;`,
  "publish/model.ts": `import Anthropic from "@anthropic-ai/sdk"; export const a = Anthropic;`,
  "think/database.ts": `import { Client } from "pg"; export const a = Client;`,
  "model/database.ts": `import { Client } from "pg"; export const a = Client;`,
  "stage/database.ts": `import Client from "pg/lib/client.js"; export const a = Client;`,
  "journal/process.ts": `import { spawn } from "node:child_process"; export const run = spawn;`,
  "journal/network.ts": `import { get } from "node:http"; export const ask = get;`,
  "journal/model.ts": `import Anthropic from "@anthropic-ai/sdk"; export const a = Anthropic;`,
  "think/model.ts": `import Anthropic from "@anthropic-ai/sdk"; export const a = Anthropic;`,
  "think/inside.ts": `import { APIError } from "@anthropic-ai/sdk/core/error"; export const a = APIError;`,
};

const fileOf = (rule: string): string =>
  `${rule.replace(/^.*\((.*)\)$/, "$1")}.ts`;

let folder = "";
let report = "";

/**
 * A copy of our configuration beside broken code. The real path matters: given a path that goes
 * through a link, as the temporary folder of a Mac does, the linter may read nothing and pass.
 */
beforeAll(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), "vizzori-lint-")));
  await Promise.all(
    ["git", "host", "journal", "model", "publish", "stage", "think"].map(
      (part) => mkdir(join(folder, "src", part), { recursive: true }),
    ),
  );
  // Another system than Windows ignores the kind. There it is the one that needs no rights.
  await symlink(
    join(REVIEW, "node_modules"),
    join(folder, "node_modules"),
    "junction",
  );
  await Promise.all([
    copyFile(join(REVIEW, ".oxlintrc.json"), join(folder, ".oxlintrc.json")),
    copyFile(join(REVIEW, "tsconfig.json"), join(folder, "tsconfig.json")),
    writeFile(
      join(folder, "src", "cycle.ts"),
      `import { a } from "./no-cycle.ts";\nexport const b = (): number => a();\n`,
    ),
    ...Object.entries(TRESPASSES).map(([file, code]) =>
      writeFile(join(folder, "src", file), `${code}\nexport {};\n`),
    ),
    ...Object.entries(BROKEN).map(([rule, code]) =>
      writeFile(join(folder, "src", fileOf(rule)), `${code}\nexport {};\n`),
    ),
  ]);
  report = await lint(folder);
}, 60_000);

afterAll(() => rm(folder, { recursive: true, force: true }));

function lint(cwd: string): Promise<string> {
  const oxlint = join(REVIEW, "node_modules", "oxlint", "bin", "oxlint");
  const args = [oxlint, "--type-aware", "--format", "unix", "src"];
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      args,
      { cwd, timeout: 50_000 },
      (_failure, out) => resolve(out),
    );
  });
}

test.each(Object.keys(TRESPASSES))(
  "src/%s takes more than its part may",
  (file) => {
    const found = report
      .split("\n")
      .filter((line) => line.includes(`src/${file}:`));

    expect(found.join("\n")).toContain("[Error/eslint(no-restricted-imports)]");
  },
);

test.each(Object.keys(BROKEN))("the linter finds %s", (rule) => {
  const found = report
    .split("\n")
    .filter((line) => line.includes(`src/${fileOf(rule)}:`));

  expect(found.join("\n")).toContain(`[Error/${rule}]`);
});
