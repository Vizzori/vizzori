import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { isCommitSha } from "../../src/git/commit.ts";
import { openSnapshot } from "../../src/git/snapshot.ts";
import { findGit } from "../../src/git/version/find.ts";
import { GIT, makeRepository, toolsAt } from "./repository.ts";
import { WINDOWS } from "../windows.ts";
import { PATIENCE_MS } from "../patience.ts";

test("ARCH-NO-EXECUTION: a link out of the repository leads nowhere", async () => {
  const repository = makeRepository();
  repository.link("notes.txt", "/etc/passwd");
  repository.link("system", "/etc");
  const call = await toolsAt(repository.folder, repository.commit());

  const link = await call("read_file", { path: "notes.txt" });
  const behind = await call("read_file", { path: "system/passwd" });

  expect(link).toEqual({
    ok: true,
    text: "notes.txt is a symbolic link. It is not followed. Its target:\n/etc/passwd",
  });
  expect(behind).toEqual({
    ok: false,
    text: "There is no system/passwd in this commit.",
  });
});

test.each([
  "../secret.txt",
  "/etc/passwd",
  "src/../../secret.txt",
  "a\0b",
  "..",
])(
  "ARCH-NO-EXECUTION: a path that leaves the repository is refused: %j",
  async (path) => {
    const repository = makeRepository();
    const call = await toolsAt(repository.folder, repository.commit());

    const answers = [
      await call("read_file", { path }),
      await call("list_files", { path }),
      await call("search", { pattern: "root", path }),
    ];

    for (const answer of answers) {
      expect(answer.ok).toBe(false);
      expect(answer.text).toContain("path from the root of the repository");
    }
  },
);

test("ARCH-NO-EXECUTION: files are read at the commit, not from the working copy", async () => {
  const repository = makeRepository();
  repository.write({ "a.ts": "at the commit\n" });
  const commit = repository.commit();
  repository.write({ "a.ts": "a later commit\n" });
  repository.commit();
  repository.write({ "a.ts": "on the disk\n", "new.ts": "on the disk\n" });
  const call = await toolsAt(repository.folder, commit);

  expect((await call("read_file", { path: "a.ts" })).text).toContain(
    "at the commit",
  );
  expect((await call("search", { pattern: "disk" })).text).toBe(
    "Nothing found.",
  );
  expect((await call("list_files", {})).text).toBe("a.ts (14 bytes)");
});

test("ARCH-NO-EXECUTION: a bare repository is enough, and a subfolder sees the whole", async () => {
  const repository = makeRepository();
  repository.write({ "a.ts": "one\n", "src/b.ts": "one\n" });
  const commit = repository.commit();
  repository.git("clone", "--quiet", "--bare", ".", "copy.git");

  for (const folder of [
    join(repository.folder, "copy.git"),
    join(repository.folder, "src"),
  ]) {
    const call = await toolsAt(folder, commit);
    expect((await call("search", { pattern: "one" })).text).toBe(
      "a.ts:1: one\nsrc/b.ts:1: one",
    );
  }
});

test("ARCH-NO-EXECUTION: a configuration that loads code is not run", async () => {
  const repository = makeRepository();
  const ran = join(repository.folder, "ran");
  repository.write({
    ".gitattributes": "*.ts filter=evil diff=evil\n",
    "a.ts": "one\n",
    ".gitmodules":
      '[submodule "x"]\n\tpath = x\n\turl = https://example.com/x\n\tupdate = !touch ran\n',
  });
  const commit = repository.commit();
  const program = `sh -c 'touch "${ran}"; cat'`;
  for (const name of [
    "filter.evil.smudge",
    "filter.evil.clean",
    "diff.evil.textconv",
  ]) {
    repository.git("config", name, program);
  }
  repository.git("config", "core.fsmonitor", program);
  repository.git("config", "core.pager", program);
  rmSync(ran, { force: true });
  const call = await toolsAt(repository.folder, commit);

  expect((await call("read_file", { path: "a.ts" })).ok).toBe(true);
  expect((await call("search", { pattern: "one" })).text).toBe("a.ts:1: one");
  expect((await call("list_files", {})).ok).toBe(true);
  expect(existsSync(ran)).toBe(false);
});

test("REVIEW-UNTRUSTED: a change cannot hide its files from the search", async () => {
  const repository = makeRepository();
  repository.write({
    ".gitattributes": "*.ts binary\n",
    "a.ts": "eval(input)\n",
  });
  const commit = repository.commit();
  // Some versions of git read the attributes of HEAD by themselves. This setting makes all of them.
  repository.git("config", "attr.tree", "HEAD");
  const call = await toolsAt(repository.folder, commit);

  expect((await call("search", { pattern: "eval(" })).text).toBe(
    "a.ts:1: eval(input)",
  );
});

test("ARCH-NO-EXECUTION: a replaced object does not change what is read", async () => {
  const repository = makeRepository();
  repository.write({ "a.ts": "the real text\n" });
  const commit = repository.commit();
  repository.write({ "b.ts": "another text\n" });
  repository.commit();
  repository.git("replace", "HEAD~:a.ts", "HEAD:b.ts");
  const call = await toolsAt(repository.folder, commit);

  expect((await call("read_file", { path: "a.ts" })).text).toContain(
    "the real text",
  );
});

test("ARCH-NO-EXECUTION: a missing file is not fetched from a server", async () => {
  const repository = makeRepository();
  repository.write({ "a.ts": "one\n" });
  const commit = repository.commit();
  repository.git("config", "uploadpack.allowFilter", "true");
  repository.git(
    "clone",
    "-q",
    "--bare",
    "--filter=blob:none",
    `file://${repository.folder}`,
    "p.git",
  );
  const call = await toolsAt(join(repository.folder, "p.git"), commit);

  await expect(call("read_file", { path: "a.ts" })).rejects.toMatchObject({
    code: "git failed",
  });
});

test("a commit or a repository that is not there is an outcome, not an empty review", async () => {
  const repository = makeRepository();
  repository.commit();
  const { signal } = new AbortController();
  const absent = "1".repeat(40);
  if (!isCommitSha(absent)) throw new Error("not a commit");

  const noCommit = await openSnapshot(
    { folder: repository.folder, program: GIT },
    absent,
    signal,
  );
  const noRepository = await openSnapshot(
    { folder: "/", program: GIT },
    absent,
    signal,
  );

  expect(noCommit).toMatchObject({ ok: false, reason: "no such commit" });
  expect(noRepository).toMatchObject({ ok: false, reason: "no repository" });
});

/** A git that never answers. It leaves its process number behind. */
function stuckGit(folder: string): string {
  mkdirSync(join(folder, "bin"));
  writeFileSync(
    join(folder, "bin", "git"),
    "#!/bin/sh\necho $$ > pid\nexec /bin/sleep 60\n",
    {
      mode: 0o755,
    },
  );
  return join(folder, "bin");
}

const isRunning = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false; // The process is gone. That is what the test asks.
  }
};

test.skipIf(WINDOWS)(
  "ARCH-ROUND: a cancelled run stops git at once (not on Windows: no script can stand in for git there)",
  async () => {
    const repository = makeRepository();
    const commit = repository.commit();
    const program = { ...GIT, ...findGit(stuckGit(repository.folder), "/") };
    const stop = new AbortController();

    const opening = openSnapshot(
      { folder: repository.folder, program },
      commit,
      stop.signal,
    );
    const pid = await vi.waitUntil(() => {
      const file = join(repository.folder, "pid");
      return existsSync(file) && Number(readFileSync(file, "utf8"));
      // On a busy computer a process takes more than a second to start.
    }, PATIENCE_MS);
    stop.abort(new Error("a new push arrived"));

    await expect(opening).rejects.toThrow("a new push arrived");
    await vi.waitUntil(() => !isRunning(pid), PATIENCE_MS);
  },
);

test.skipIf(WINDOWS)(
  "a git that does not answer is a failure, not a missing repository (not on Windows: no script can stand in for git there)",
  async () => {
    const repository = makeRepository();
    const commit = repository.commit();
    const program = {
      ...GIT,
      ...findGit(stuckGit(repository.folder), "/"),
      timeLimitMs: 300,
    };
    const { signal } = new AbortController();

    await expect(
      openSnapshot({ folder: repository.folder, program }, commit, signal),
    ).rejects.toMatchObject({ code: "git failed" });
  },
);

test("a computer without git is a failure", async () => {
  const repository = makeRepository();
  const commit = repository.commit();
  const program = { ...GIT, ...findGit(repository.folder, "/") };
  const { signal } = new AbortController();

  await expect(
    openSnapshot({ folder: repository.folder, program }, commit, signal),
  ).rejects.toMatchObject({ code: "git did not start" });
});
