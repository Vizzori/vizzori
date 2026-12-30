import { expect, test } from "vitest";
import { openSnapshot } from "../../src/git/snapshot.ts";
import { readOnlyTools } from "../../src/think/read-only-tools.ts";
import { EVERYTHING, GIT, makeRepository, toolsAt } from "./repository.ts";

test("the model is offered four tools, and none takes a repository or a commit", async () => {
  const repository = makeRepository();
  const commit = repository.commit();
  const { signal } = new AbortController();
  const opened = await openSnapshot(
    { folder: repository.folder, program: GIT },
    commit,
    signal,
  );
  if (!opened.ok) throw new Error(opened.reason);

  const tools = readOnlyTools(opened.snapshot, [], EVERYTHING);

  expect(
    tools.map(({ name, inputSchema }) => [
      name,
      Object.keys(inputSchema.properties),
    ]),
  ).toEqual([
    ["read_file", ["path", "from_line", "to_line"]],
    ["search", ["pattern", "regex", "path"]],
    ["list_files", ["path", "recursive"]],
    ["read_diff", ["path", "part"]],
  ]);
  expect(tools[0]?.inputSchema).toMatchObject({
    type: "object",
    required: ["path"],
    additionalProperties: false,
  });
});

test.each([
  ["read_file", {}, "path is missing"],
  ["read_file", null, "The input is not an object"],
  ["read_file", { path: 7 }, "path is not a string"],
  [
    "read_file",
    { path: "a.ts", from_line: 1.5 },
    "from_line is not a whole number",
  ],
  [
    "read_file",
    { path: "a.ts", commit: "main" },
    "commit is not a field of this tool",
  ],
  ["search", { pattern: "" }, "The pattern is empty"],
  ["search", { pattern: "a\nb" }, "one line"],
  ["list_files", { recursive: "yes" }, "recursive is not true or false"],
])("%s refuses the input %j", async (tool, input, reason) => {
  const repository = makeRepository();
  const call = await toolsAt(repository.folder, repository.commit());

  const answer = await call(tool, input);

  expect(answer.ok).toBe(false);
  expect(answer.text).toContain(reason);
});
