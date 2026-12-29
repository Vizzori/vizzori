import { expect, test } from "vitest";
import { runGit } from "../../src/git/process.ts";
import { GIT, makeRepository } from "../think/repository.ts";

const ask = (folder: string, ...args: string[]) =>
  runGit(
    { program: GIT, folder, args, maxBytes: 10_000 },
    new AbortController().signal,
  );

test("ARCH-NO-EXECUTION: git reads no settings of the user, and accepts that on every system", async () => {
  const { folder } = makeRepository();

  const answer = await ask(folder, "config", "--global", "--list");

  expect(answer).toMatchObject({ kind: "ended", exit: 0, err: "" });
  expect(answer.kind === "ended" && answer.out.toString("utf8")).toBe("");
});
