import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { openSnapshot } from "../../src/git/snapshot.ts";
import {
  settingsOf,
  type ReviewerDefinition,
} from "../../src/reviewer/definition.ts";
import { instructionsHash } from "../../src/think/runner.ts";
import { GIT, makeRepository } from "../think/repository.ts";
import { everythingHeard } from "./everything-heard.ts";
import { RELEASE } from "./release.ts";

const HEAD = `# The version of each reviewer that somebody has accepted: its settings, its task, the forms of its
# answers and its tools; then all that it and the second agent hear in a review that is always the same,
# with the texts of the tools, what is hidden and where reading ends; and last the settings, such as the
# models, of the reviewers every repository has. A test fails when one is another than here. A word in a
# task can cost bugs that it found before, so first compare both with \`vizzori review replay\`. Then
# call \`npm run reviewers:accept\`, which writes this file, and say in the commit what the replay showed.
`;

const hashOf = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Which files are closed is for whoever runs vizzori, and says nothing about the reviewer. */
function openSettings(definition: ReviewerDefinition): object {
  const { closedPaths: _closed, ...settings } = settingsOf(definition);
  return settings;
}

test("REVIEW-REPLAY: no reviewer changes without anybody noticing that it was not measured", async () => {
  const repository = makeRepository();
  const opened = await openSnapshot(
    { folder: repository.folder, program: GIT },
    repository.commit(),
    new AbortController().signal,
  );
  if (!opened.ok) throw new Error(opened.reason);
  const lines: string[] = [];
  for (const [name, definition] of RELEASE.definitions) {
    const told = instructionsHash(definition, opened.snapshot);
    lines.push(
      `${name} ${hashOf([openSettings(definition), told])}\n`,
      `${name}-hears ${hashOf(await everythingHeard(definition))}\n`,
    );
  }
  const shipped = RELEASE.reviewers.map(({ definition }) =>
    openSettings(definition),
  );
  lines.push(`every-repository ${hashOf(shipped)}\n`);

  await expect(HEAD + lines.join("")).toMatchFileSnapshot(
    "../../reviewers/measured.txt",
  );
});
