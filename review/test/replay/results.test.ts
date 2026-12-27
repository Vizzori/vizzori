import { expect, test } from "vitest";
import { folderFor } from "../../src/replay/results.ts";
import { readDefinition } from "../../src/reviewer/definition.ts";
import { instructionsHash } from "../../src/think/runner.ts";
import { openSnapshot } from "../../src/git/snapshot.ts";
import { GIT, makeRepository } from "../think/repository.ts";

test("REVIEW-REPLAY: what one reviewer found is never counted for another reviewer", async () => {
  const read = await readDefinition("bugs");
  if (!read.ok) throw new Error(read.problem);
  const { definition } = read;
  const { verifier } = definition;
  const repository = makeRepository();
  const opened = await openSnapshot(
    { folder: repository.folder, program: GIT },
    repository.commit(),
    new AbortController().signal,
  );
  if (!opened.ok) throw new Error(opened.reason);
  const nameOf = (one: typeof definition): string =>
    folderFor(one, instructionsHash(one, opened.snapshot));

  const others = [
    { ...definition, task: `${definition.task} Be brief.` },
    { ...definition, model: "claude-opus-5-6" },
    { ...definition, effort: "high" as const },
    { ...definition, limits: { ...definition.limits, turns: 41 } },
    { ...definition, verifier: { ...verifier, task: "Verify." } },
    { ...definition, verifier: { ...verifier, effort: "high" as const } },
  ];

  const names = [definition, ...others].map(nameOf);
  expect(new Set(names).size).toBe(names.length);
  expect(nameOf({ ...definition })).toBe(names[0]);
  expect(names[0]).toMatch(/^bugs-claude-opus-5-5-medium-[0-9a-f]{12}$/);
});
