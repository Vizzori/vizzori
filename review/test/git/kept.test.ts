import { existsSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { Key } from "../../src/access/access.ts";
import { cleanFetched } from "../../src/git/kept/clean.ts";
import { runGit } from "../../src/git/process.ts";
import { fetchInto } from "../../src/git/remote/fetch.ts";
import { divides, emptyFolder } from "../command/command.ts";
import { DIALECTS } from "../host/dialects.ts";
import { READ_TOKEN, startHost } from "../host/fake-host.ts";
import { GIT, type TestRepository } from "../think/repository.ts";

const { signal } = new AbortController();
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

/** A folder for the code of one project, and what is done with it. */
async function shelf(repository: TestRepository = divides()) {
  const host = await startHost("GitHub", repository);
  const folder = join(emptyFolder(), "shop");
  const url = `${host.url}/${DIALECTS.GitHub.git}`;
  return {
    folder,
    fetch: (
      name: string,
      { limitMs = 20_000, from = "refs/heads/my-branch" } = {},
    ) =>
      fetchInto(
        {
          folder,
          program: {
            ...GIT,
            outside: { ...GIT.outside, fetchLimitMs: limitMs },
          },
        },
        { url, key: new Key(READ_TOKEN) },
        [[from, name]],
        signal,
      ),
    clean: () =>
      cleanFetched(
        { folder, program: GIT },
        new Date(Date.now() - 90 * DAY_MS),
        signal,
      ),
    has: async (name: string): Promise<boolean> => {
      const args = ["--git-dir=.", "cat-file", "-e", name];
      const answer = await runGit(
        { program: GIT, folder, args, maxBytes: 10_000 },
        signal,
      );
      return answer.kind === "ended" && answer.exit === 0;
    },
    /** As if this name had been fetched some time ago. */
    age: (name: string, ms: number): void =>
      setAge(join(folder, "fetched", name), ms),
  };
}

function setAge(file: string, ms: number): void {
  const then = new Date(Date.now() - ms);
  utimesSync(file, then, then);
}

test("reviews of one project that start together all get its code", async () => {
  const { fetch, folder } = await shelf();

  const all = await Promise.all(
    ["one", "one", "two", "three"].map((name) => fetch(`refs/${name}/head`)),
  );

  expect(all).toEqual(all.map(() => ({ ok: true })));
  expect(existsSync(`${folder}.lock`)).toBe(false);
});

test("what a killed git left locked does not lock the project for ever", async () => {
  const { fetch, folder } = await shelf();
  expect(await fetch("refs/one/head")).toEqual({ ok: true });
  for (const name of ["config.lock", "packed-refs.lock", "refs/one/head.lock"])
    writeFileSync(join(folder, name), "");

  expect(await fetch("refs/one/head", { from: "refs/heads/main" })).toEqual({
    ok: true,
  });
});

test("a process that is dead holds nobody up, and one that works does", async () => {
  const { fetch, folder } = await shelf();
  const lock = `${folder}.lock`;
  writeFileSync(lock, "somebody else");

  expect(await fetch("refs/one/head", { limitMs: 600 })).toMatchObject({
    ok: false,
    detail: expect.stringContaining("other reviews were fetching"),
  });
  expect(existsSync(lock)).toBe(true);

  setAge(lock, 2 * 60_000);
  expect(await fetch("refs/one/head")).toEqual({ ok: true });
  expect(existsSync(lock)).toBe(false);
});

test("a repository that takes too long: the setting that gives it more is named", async () => {
  const folder = join(emptyFolder(), "shop");
  const silent = createServer(() => undefined).listen(0, "127.0.0.1");
  await new Promise((resolve) => silent.once("listening", resolve));
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        silent.close(() => resolve());
        silent.closeAllConnections();
      }),
  );
  const address = silent.address();
  const port = typeof address === "object" ? address?.port : undefined;
  const outside = { ...GIT.outside, fetchLimitMs: 2_000 };

  const fetched = await fetchInto(
    { folder, program: { ...GIT, outside } },
    { url: `http://127.0.0.1:${port}/shop.git`, key: new Key(READ_TOKEN) },
    [["refs/heads/main", "refs/one"]],
    signal,
  );

  expect(fetched).toMatchObject({
    ok: false,
    detail: expect.stringContaining("VIZZORI_FETCH_MINUTES"),
  });
});

test("old code goes with the last commit that needs it, and the rest is packed", async () => {
  const repository = divides();
  const { fetch, folder, age, clean, has } = await shelf(repository);
  await fetch("refs/vizzori/1/head");
  const old = repository.git("rev-parse", "my-branch");
  await fetch("refs/vizzori/2/head", { from: "refs/heads/main" });
  const young = repository.git("rev-parse", "main");
  age("refs/vizzori/1/head", 91 * DAY_MS);
  age("refs/vizzori/2/head", 3 * HOUR_MS);

  expect(await clean()).toBe("kept");

  expect(await has("refs/vizzori/1/head")).toBe(false);
  expect(await has(old)).toBe(false);
  expect(await has(young)).toBe(true);
  const packs = readdirSync(join(folder, "objects", "pack"));
  expect(packs.filter((name) => name.endsWith(".pack"))).toHaveLength(1);
  // The next fetch finds everything as it needs it.
  expect(await fetch("refs/vizzori/1/head")).toEqual({ ok: true });
  expect(await has(old)).toBe(true);
});

test("code that a review may be reading stays, and so does a folder where somebody works", async () => {
  const { fetch, folder, age, clean, has } = await shelf();
  await fetch("refs/vizzori/1/head");
  await fetch("refs/vizzori/2/head");
  age("refs/vizzori/1/head", 91 * DAY_MS);

  expect(await clean()).toBe("in use");
  expect(await has("refs/vizzori/1/head")).toBe(true);

  age("refs/vizzori/2/head", 91 * DAY_MS);
  writeFileSync(`${folder}.lock`, "somebody else");
  expect(await clean()).toBe("in use");
  expect(existsSync(folder)).toBe(true);
});

test("the folder of a project goes when all in it is old", async () => {
  const { fetch, folder, age, clean } = await shelf();
  await fetch("refs/vizzori/1/head");
  age("refs/vizzori/1/head", 91 * DAY_MS);

  expect(await clean()).toBe("deleted");

  expect(existsSync(folder)).toBe(false);
  expect(existsSync(`${folder}.lock`)).toBe(false);
});
