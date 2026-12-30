import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { emptyFolder, findings, start } from "./command.ts";
import { oldPullRequest, replayDesk } from "./replay-desk.ts";

describe("a set with a mistake costs nothing", () => {
  test("every mistake is named", async () => {
    const { entry } = oldPullRequest("apples");
    const desk = await replayDesk(
      [],
      [
        { ...entry, id: "Apples 1" },
        { ...entry, id: "short", head: "abc1234" },
        { ...entry, id: "extra", verdict: "good" },
        { ...entry, id: "twice" },
        { ...entry, id: "twice" },
        { ...entry, id: "bug", bugs: [{ path: "a.ts" }] },
      ],
    );

    const { code, out, err } = await desk.replay().ended;

    expect(code).toBe(1);
    expect(out).toBe("");
    expect(err).toContain("The replay did not begin");
    expect(err).toMatch(/pull request 1: id must be/);
    expect(err).toMatch(/pull request 2: head must be the full name/);
    expect(err).toMatch(/pull request 3: there is no field verdict/);
    expect(err).toMatch(/pull request 5: there is another twice/);
    expect(err).toMatch(/pull request 6: bugs must be/);
    expect(desk.run.requests()).toEqual([]);
  });

  test("what the set names has to be there", async () => {
    const { entry } = oldPullRequest("apples");
    const desk = await replayDesk(
      [],
      [
        { ...entry, id: "nowhere", repository: "not-there" },
        { ...entry, id: "no-head", head: "a".repeat(40) },
        { ...entry, id: "no-base", base: "b".repeat(40) },
      ],
    );

    const { code, err } = await desk.replay().ended;

    expect(code).toBe(1);
    expect(err).toMatch(/nowhere: .*set[/\\]not-there is not/);
    expect(err).toContain(`no-head: there is no commit ${"a".repeat(40)}`);
    expect(err).toContain(`no-base: there is no commit ${"b".repeat(40)}`);
    expect(desk.run.requests()).toEqual([]);
  });

  test("no set, an empty one, and one that is no YAML", async () => {
    const desk = await replayDesk([], []);
    const empty = await desk.replay().ended;
    writeFileSync(join(desk.folder, "set.yaml"), "pullRequests: [");
    const broken = await desk.replay().ended;
    rmSync(join(desk.folder, "set.yaml"));
    const absent = await desk.replay().ended;

    for (const { code, err } of [empty, broken, absent]) {
      expect(code).toBe(1);
      expect(err).toContain("The replay did not begin");
    }
    expect(empty.err).toContain("no pull request");
    expect(absent.err).toContain("set.yaml");
  });

  test("a repository is found from the folder of the set", async () => {
    const old = oldPullRequest("apples");
    const desk = await replayDesk([findings()], []);
    mkdirSync(join(desk.folder, "code"));
    old.repository.git(
      "clone",
      "--quiet",
      "--bare",
      old.repository.folder,
      join(desk.folder, "code", "shop.git"),
    );
    desk.write([{ ...old.entry, repository: "code/shop.git" }]);

    const { code } = await desk.replay("--runs", "1").ended;

    expect(code).toBe(0);
  });
});

test("options of the replay that make no sense are refused", async () => {
  const folder = emptyFolder();
  const set = ["review", "replay", "--set", folder];
  const wrong: readonly (readonly string[])[] = [
    ["review", "replay", "--budget", "9"],
    set,
    [...set, "--budget", "lots"],
    [...set, "--budget", "0"],
    [...set, "--budget", "2.99"],
    [...set, "--budget", "9", "--runs", "0"],
    [...set, "--budget", "9", "--runs", "11"],
    [...set, "--budget", "9", "--base", "main"],
    ["review", "--base", "main", "--head", "main", "--set", folder],
  ];

  const ends = await Promise.all(
    wrong.map((args) => start(args, { folder }).ended),
  );

  for (const { code, out, err } of ends) {
    expect(code).toBe(2);
    expect(err).toContain("vizzori review replay --set");
    expect(out).toBe("");
  }
  expect(ends[4]?.err).toContain("at least $3.00");
});
