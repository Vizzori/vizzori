import { expect, test } from "vitest";
import { NO_FILE, runGit } from "../../src/git/process.ts";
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

test("ARCH-NO-EXECUTION: a hook in a repository does not run when hooks are looked for in no file", async () => {
  const repository = makeRepository();
  repository.write({ ".git/hooks/post-index-change": "#!/bin/sh\n" });
  const hook = ["hook", "run", "post-index-change"];

  const answer = await ask(
    repository.folder,
    "-c",
    `core.hooksPath=${NO_FILE}`,
    ...hook,
  );

  expect(answer).toMatchObject({ kind: "ended", exit: 1 });
  expect(answer.kind === "ended" && answer.err).toMatch(/cannot find a hook/);
});
