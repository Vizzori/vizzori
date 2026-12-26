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
  await mkdir(join(folder, "src", "git"), { recursive: true });
  await symlink(join(REVIEW, "node_modules"), join(folder, "node_modules"));
  await Promise.all([
    copyFile(join(REVIEW, ".oxlintrc.json"), join(folder, ".oxlintrc.json")),
    copyFile(join(REVIEW, "tsconfig.json"), join(folder, "tsconfig.json")),
    writeFile(
      join(folder, "src", "cycle.ts"),
      `import { a } from "./no-cycle.ts";\nexport const b = (): number => a();\n`,
    ),
    writeFile(
      join(folder, "src", "git", "network.ts"),
      `import { get } from "node:http";\nexport const ask = get;\n`,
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

test("the folder that may start a process may not talk to the network", () => {
  const found = report
    .split("\n")
    .filter((line) => line.includes("src/git/network.ts:"));

  expect(found.join("\n")).toContain("[Error/eslint(no-restricted-imports)]");
});

test.each(Object.keys(BROKEN))("the linter finds %s", (rule) => {
  const found = report
    .split("\n")
    .filter((line) => line.includes(`src/${fileOf(rule)}:`));

  expect(found.join("\n")).toContain(`[Error/${rule}]`);
});
