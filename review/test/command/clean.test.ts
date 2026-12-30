import {
  existsSync,
  mkdirSync,
  readdirSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { pullRequestDesk } from "../host/pull-request-desk.ts";
import { emptyFolder, findings, start } from "./command.ts";

const DAY_MS = 24 * 60 * 60_000;

function setAge(file: string, days: number): void {
  const then = new Date(Date.now() - days * DAY_MS);
  utimesSync(file, then, then);
}

const clean = (state: string, ...more: string[]) =>
  start(["review", "clean", ...more], {
    folder: emptyFolder(),
    environment: { XDG_STATE_HOME: state },
  }).ended;

test("records and code of more than 90 days go, and the rest stays", async () => {
  const desk = await pullRequestDesk("GitHub", [findings()]);
  expect((await desk.review()).code).toBe(0);
  const runs = join(desk.state, "runs");
  const [young = ""] = readdirSync(runs);
  for (const name of [
    "old.json",
    "killed.json.unfinished",
    "killed.json.unfinished.new",
    "notes.txt",
  ]) {
    writeFileSync(join(runs, name), "{}");
    setAge(join(runs, name), 91);
  }
  const home = join(desk.state, "..");

  const first = await clean(home);

  expect(first).toMatchObject({ code: 0, err: "" });
  expect(first.out).toMatch(
    /^Deleted 3 records and the code of 0 projects, older than 90 days, in /,
  );
  expect(first.out).toMatch(/^Left alone the code of 1 project,/m);
  expect(readdirSync(runs).toSorted()).toEqual([young, "notes.txt"].toSorted());
  const code = join(desk.state, "code");
  const [project = ""] = readdirSync(code);
  expect(existsSync(join(code, project, "HEAD"))).toBe(true);

  const marks = join(code, project, "fetched", "refs", "vizzori", "12");
  for (const name of readdirSync(marks)) setAge(join(marks, name), 8);
  setAge(join(runs, young), 8);
  const second = await clean(home, "--days", "7");

  expect(second.out).toMatch(/^Deleted 1 record and the code of 1 project,/);
  expect(second.out).not.toContain("Left alone");
  expect(readdirSync(code)).toEqual([]);
  expect(readdirSync(runs)).toEqual(["notes.txt"]);
});

test("before the first review there is nothing to delete", async () => {
  expect(await clean(emptyFolder())).toMatchObject({ code: 0, err: "" });
});

test("a folder that cannot be cleaned is named, and the others are clean", async () => {
  const state = emptyFolder();
  const runs = join(state, "vizzori", "runs");
  mkdirSync(runs, { recursive: true });
  writeFileSync(join(runs, "old.json"), "{}");
  setAge(join(runs, "old.json"), 91);
  // It was fetched, and is no repository any more.
  const broken = join(state, "vizzori", "code", "shop");
  const mark = join(broken, "fetched", "refs", "one");
  mkdirSync(join(mark, ".."), { recursive: true });
  writeFileSync(mark, "");
  setAge(mark, 1);

  const { code, out, err } = await clean(state);

  expect(code).toBe(1);
  expect(out).toMatch(/^Deleted 1 record /);
  expect(err).toMatch(/^Not all is clean: .*shop/);
});

test.each([["0"], ["soon"], ["3651"]])("--days %s is refused", async (days) => {
  expect((await clean(emptyFolder(), "--days", days)).code).toBe(2);
});
