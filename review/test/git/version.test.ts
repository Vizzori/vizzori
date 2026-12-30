import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { findGit } from "../../src/git/version/find.ts";
import { gitProblem } from "../../src/git/version/version.ts";
import { BRANCHES, deskWith, emptyFolder, start } from "../command/command.ts";
import { pullRequestDesk } from "../host/pull-request-desk.ts";
import { GIT } from "../think/repository.ts";
import { WINDOWS } from "../windows.ts";

const { signal } = new AbortController();

/** A folder with a program called git that says this about itself, and does nothing else. */
function gitThatSays(version: string): string {
  const folder = emptyFolder();
  const text = `#!/bin/sh\n[ "$*" = version ] && echo '${version}' && exit\necho 'unknown option' >&2\nexit 129\n`;
  writeFileSync(join(folder, "git"), text, { mode: 0o755 });
  return folder;
}

test("the git of this computer is new enough", async () => {
  const where = { folder: emptyFolder(), program: GIT };

  expect(await gitProblem(where, signal)).toBeUndefined();
});

test("a computer without git hears that it needs one, and which", async () => {
  const folder = emptyFolder();
  const program = { ...GIT, ...findGit(folder, "/") };

  expect(await gitProblem({ folder, program }, signal)).toMatch(
    /^Git 2\.45 or newer is needed\. git did not start/,
  );
});

describe.skipIf(WINDOWS)(
  "a git that cannot do the work (not on Windows: no script can stand in for git there)",
  () => {
    test.each([
      ["git version 2.39.5", "and this is 2.39.5."],
      ["git version 2.44.9 (Apple Git-154)", "and this is 2.44.9."],
      ["git version 1.99.0", "and this is 1.99.0."],
      ["something else", "and this one does not say which it is."],
    ])("%s", async (version, words) => {
      const folder = gitThatSays(version);
      const program = { ...GIT, ...findGit(folder, "/") };

      expect(await gitProblem({ folder, program }, signal)).toBe(
        `Git 2.45 or newer is needed, ${words}`,
      );
    });

    test.each(["git version 2.45.0", "git version 3.0.0"])(
      "%s is enough",
      async (version) => {
        const folder = gitThatSays(version);
        const program = { ...GIT, ...findGit(folder, "/") };

        expect(await gitProblem({ folder, program }, signal)).toBeUndefined();
      },
    );

    test("REVIEW-FAIL-LOUD: a review with an old git names it, and asks nobody", async () => {
      const desk = await deskWith([]);
      const PATH = gitThatSays("git version 2.39.5");

      const { ended } = start(["review", ...BRANCHES], {
        folder: desk.repository.folder,
        environment: { ...desk.environment, PATH },
      });

      expect(await ended).toEqual({
        code: 1,
        out: "",
        err: "The review did not happen: Git 2.45 or newer is needed, and this is 2.39.5.\n",
      });
      expect(desk.run.requests()).toEqual([]);
    });

    test("so does the review of a pull request, and does not say that somebody pushed", async () => {
      const desk = await pullRequestDesk("GitHub", []);
      const PATH = gitThatSays("git version 2.39.5");

      const { ended } = start(["review", "--pull-request", desk.host.link], {
        folder: desk.folder,
        environment: { ...desk.environment, PATH },
      });

      expect((await ended).err).toBe(
        "The review did not happen: Git 2.45 or newer is needed, and this is 2.39.5.\n",
      );
      expect(desk.host.asked()).toEqual([]);
    });
  },
);
