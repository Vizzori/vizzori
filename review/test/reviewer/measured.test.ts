import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { openSnapshot } from "../../src/git/snapshot.ts";
import { settingsOf } from "../../src/reviewer/definition.ts";
import { instructionsHash } from "../../src/think/runner.ts";
import { GIT, makeRepository } from "../think/repository.ts";
import { RELEASE } from "./release.ts";

const HEAD = `# The version of each reviewer that somebody has accepted: its settings, its task, the forms of its
# answers and its tools. A test fails when one is another than here. A word in a task can cost bugs
# that it found before, so first compare both with \`vizzori review replay\`. Then call
# \`npm run reviewers:accept\`, which writes this file, and say in the commit what the replay showed.
`;

test("REVIEW-REPLAY: no reviewer changes without anybody noticing that it was not measured", async () => {
  const repository = makeRepository();
  const opened = await openSnapshot(
    { folder: repository.folder, program: GIT },
    repository.commit(),
    new AbortController().signal,
  );
  if (!opened.ok) throw new Error(opened.reason);
  const lines = [...RELEASE.definitions].map(([name, definition]) => {
    // Which files are closed is for whoever runs vizzori, and says nothing about the reviewer.
    const { closedPaths: _closed, ...settings } = settingsOf(definition);
    const version = createHash("sha256")
      .update(
        JSON.stringify([
          settings,
          instructionsHash(definition, opened.snapshot),
        ]),
      )
      .digest("hex");
    return `${name} ${version}\n`;
  });

  await expect(HEAD + lines.join("")).toMatchFileSnapshot(
    "../../reviewers/measured.txt",
  );
});
