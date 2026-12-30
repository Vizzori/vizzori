import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { Key } from "../../src/access/access.ts";
import { fetchInto } from "../../src/git/remote/fetch.ts";
import { divides, emptyFolder } from "../command/command.ts";
import { READ_TOKEN } from "../host/fake-host.ts";
import { GIT } from "../think/repository.ts";
import { DAY_MS, HOUR_MS, setAge, shelf } from "./shelf.ts";

const { signal } = new AbortController();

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

test("a branch that was pushed over leaves nothing behind, and neither does a fetch that was killed", async () => {
  const repository = divides();
  const { fetch, folder, age, clean, has } = await shelf(repository);
  repository.git("switch", "--quiet", "my-branch");
  const pushedOver: string[] = [];
  for (const key of ["one", "two", "three"]) {
    repository.write({ "src/key.ts": `export const key = "${key}";\n` });
    pushedOver.push(repository.commit());
    expect(await fetch("refs/vizzori/1/head")).toEqual({ ok: true });
    repository.git("reset", "--quiet", "--hard", "HEAD~1");
  }
  const newest = pushedOver.pop() ?? "";
  const packs = join(folder, "objects", "pack");
  writeFileSync(join(packs, "tmp_pack_a1b2c3"), "half of a pack");
  writeFileSync(join(folder, "refs", "vizzori", "1", "head.lock"), "");
  age("refs/vizzori/1/head", 3 * HOUR_MS);

  expect(await clean()).toBe("kept");

  for (const commit of pushedOver) expect(await has(commit)).toBe(false);
  expect(await has(newest)).toBe(true);
  expect(readdirSync(join(folder, "objects"))).toEqual(["pack"]);
  const left = readdirSync(packs);
  expect(
    left.filter((name) => !/^pack-.*\.(pack|idx|rev)$/.test(name)),
  ).toEqual([]);
  expect(left.filter((name) => name.endsWith(".pack"))).toHaveLength(1);
  expect(existsSync(join(folder, "refs/vizzori/1/head.lock"))).toBe(false);
  // Nothing came since, so there is nothing to do.
  const before = statSync(join(packs, left[0] ?? "")).ino;
  expect(await clean()).toBe("kept");
  expect(statSync(join(packs, left[0] ?? "")).ino).toBe(before);
  // The next fetch finds all it needs, and goes over the packed name.
  expect(
    await fetch("refs/vizzori/1/head", { from: "refs/heads/main" }),
  ).toEqual({
    ok: true,
  });
  expect(await has(`refs/vizzori/1/head^{commit}`)).toBe(true);
});

test("a time in the future, from when the clock was wrong, keeps nothing in use", async () => {
  const { fetch, age, clean } = await shelf();
  await fetch("refs/vizzori/1/head");
  age("refs/vizzori/1/head", -DAY_MS);

  expect(await clean()).toBe("kept");
});

test("only what is new comes: a fetch knows what the folder has", async () => {
  const repository = divides();
  repository.git("switch", "--quiet", "my-branch");
  repository.write({ "large.bin": randomBytes(300_000) });
  repository.commit();
  const { fetch, folder } = await shelf(repository);
  await fetch("refs/vizzori/1/head");
  const packs = join(folder, "objects", "pack");
  const first = readdirSync(packs);
  repository.write({ "small.txt": "a word\n" });
  const newest = repository.commit();

  expect(await fetch("refs/vizzori/2/head")).toEqual({ ok: true });

  const came = readdirSync(packs).filter((name) => !first.includes(name));
  const sizes = came.map((name) => statSync(join(packs, name)).size);
  expect(Math.max(...sizes)).toBeLessThan(10_000);
  const name = join(folder, "refs", "vizzori", "2", "head");
  expect(readFileSync(name, "utf8").trim()).toBe(newest);
});
