import {
  copyFileSync,
  existsSync,
  mkdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import { findGit } from "../../src/git/version/find.ts";
import { BRANCHES, deskWith, findings, start } from "../command/command.ts";
import { WINDOWS } from "../windows.ts";

const PATH = process.env["PATH"] ?? "";
const NAME = WINDOWS ? "git.exe" : "git";

// Some shells set it, and then Windows does not look into the current folder. Most do not.
beforeEach(() => {
  vi.stubEnv("NoDefaultCurrentDirectoryInExePath", undefined);
  return () => vi.unstubAllEnvs();
});

/** Puts a program called git into a folder. When somebody starts it there, it leaves a file. */
function plant(folder: string, workFolder = folder): void {
  mkdirSync(folder, { recursive: true });
  if (!WINDOWS) {
    const text = `#!/bin/sh\ntouch '${join(workFolder, "ran")}'\n`;
    writeFileSync(join(folder, NAME), text, { mode: 0o755 });
    return;
  }
  // Node.js under another name runs a file that is called like the first argument.
  copyFileSync(process.execPath, join(folder, NAME));
  for (const name of ["version", "rev-parse", "cat-file"])
    writeFileSync(
      join(workFolder, name),
      `require("node:fs").writeFileSync(${JSON.stringify(join(workFolder, "ran"))}, "")`,
    );
}

test.each([
  ["the current folder", PATH],
  ["the current folder, which the PATH names", `.${delimiter}${PATH}`],
  ["an empty place on the PATH", `${delimiter}${PATH}`],
])(
  "ARCH-NO-EXECUTION: a git in %s does not run in place of git",
  async (_name, path) => {
    const desk = await deskWith([findings()]);
    const { folder } = desk.repository;
    plant(folder);

    const { code, err } = await start(["review", ...BRANCHES], {
      folder,
      environment: { ...desk.environment, PATH: path },
    }).ended;

    expect(existsSync(join(folder, "ran"))).toBe(false);
    expect({ code, err }).toMatchObject({ code: 0 });
  },
);

test("ARCH-NO-EXECUTION: nor does one deeper in the repository that the PATH names", async () => {
  const desk = await deskWith([findings()]);
  const { folder } = desk.repository;
  const bin = join(folder, "node_modules", ".bin");
  const below = join(folder, "src");
  plant(bin, below);

  const { code, err } = await start(["review", ...BRANCHES], {
    folder: below,
    environment: { ...desk.environment, PATH: `${bin}${delimiter}${PATH}` },
  }).ended;

  expect(existsSync(join(below, "ran"))).toBe(false);
  expect({ code, err }).toMatchObject({ code: 0 });
  // Git gets none of these places either: it starts programs of its own.
  expect(findGit(`${bin}${delimiter}${PATH}`, below).searchPath).not.toContain(
    bin,
  );
});

test.skipIf(WINDOWS)(
  "a link outside that leads into the repository is no way around (not on Windows: a link needs a right there)",
  async () => {
    const desk = await deskWith([]);
    const { folder } = desk.repository;
    plant(folder);
    const outside = join(desk.records, "..");
    mkdirSync(outside, { recursive: true });
    symlinkSync(join(folder, NAME), join(outside, NAME));

    expect(findGit(outside, folder).file).toBeUndefined();
    expect(findGit(outside, "/").file).toBe(join(outside, NAME));
  },
);

/** `C:\\a` as somebody on the network names it, here through this computer itself. */
const onNetwork = (path: string, host = "\\\\localhost\\"): string =>
  `${host}${path.replace(":", "$")}`;

test.skipIf(!WINDOWS)(
  "ARCH-NO-EXECUTION: a git in the repository does not run under a network name of this computer (only on Windows: it has such names)",
  async () => {
    const desk = await deskWith([]);
    const { folder } = desk.repository;
    const bin = join(folder, "node_modules", ".bin");
    plant(bin, folder);
    const review = (path: string) =>
      start(["review", ...BRANCHES], {
        folder,
        environment: { ...desk.environment, PATH: path },
      }).ended;

    for (const named of [
      onNetwork(bin),
      onNetwork(bin, "//127.0.0.1/"),
      onNetwork(bin, "\\\\?\\UNC\\localhost\\"),
      `"${onNetwork(bin)}"`,
    ]) {
      expect(findGit(`${named}${delimiter}${PATH}`, folder)).toEqual(
        findGit(PATH, folder),
      );
    }
    const { code, err } = await review(onNetwork(bin));

    expect(existsSync(join(folder, "ran"))).toBe(false);
    expect(code).toBe(1);
    expect(err).toContain("a git at a network path is not used");
  },
);

test.skipIf(!WINDOWS)(
  "ARCH-NO-EXECUTION: no git from the network is used, wherever it lies (only on Windows: it has such names)",
  async () => {
    const desk = await deskWith([]);
    const bin = join(desk.records, "..", "bin");
    plant(bin);

    expect(findGit(onNetwork(bin), desk.repository.folder)).toEqual({
      file: undefined,
      searchPath: "",
    });
    // This one is no network path. It only looks like one.
    expect(findGit(`\\\\?\\${bin}`, desk.repository.folder).file).toBeDefined();
  },
);

test("a folder that is no repository may be above the only git", async () => {
  const desk = await deskWith([]);
  const home = join(desk.records, "..");
  plant(join(home, "bin"));

  expect(findGit(join(home, "bin"), home).file).toBe(join(home, "bin", NAME));
});
