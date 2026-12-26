import { expect, test } from "vitest";
import { makeRepository, toolsAt } from "./repository.ts";

test("list_files shows a folder, or everything below it", async () => {
  const repository = makeRepository();
  repository.write({
    "a.ts": "one\n",
    "src/b.ts": "two!\n",
    "src/deep/c.ts": "",
    "odd\nname": "",
  });
  repository.link("docs", "src");
  repository.submodule("vendor");
  const call = await toolsAt(repository.folder, repository.commit());

  expect((await call("list_files", {})).text.split("\n")).toEqual([
    "a.ts (4 bytes)",
    "docs (symbolic link, not followed)",
    '"odd\\nname" (0 bytes)',
    "src/",
    "vendor (submodule, in another repository)",
  ]);
  expect((await call("list_files", { path: "." })).text).toContain("src/");
  expect((await call("list_files", { path: "src" })).text).toBe(
    "src/b.ts (5 bytes)\nsrc/deep/",
  );
  expect(
    (await call("list_files", { path: "src/", recursive: true })).text,
  ).toBe("src/b.ts (5 bytes)\nsrc/deep/c.ts (0 bytes)");
  expect(await call("list_files", { path: "a.ts" })).toEqual({
    ok: false,
    text: "a.ts is not a folder.",
  });
  expect(await call("list_files", { path: "scr" })).toEqual({
    ok: false,
    text: "There is no scr in this commit.",
  });
});

test("list_files shows the first entries and says that there are more", async () => {
  const repository = makeRepository();
  repository.write(
    Object.fromEntries(
      Array.from({ length: 620 }, (_, file) => [`many/${file}.txt`, ""]),
    ),
  );
  const call = await toolsAt(repository.folder, repository.commit());

  const lines = (await call("list_files", { path: "many" })).text.split("\n");

  expect(lines).toHaveLength(501);
  expect(lines.at(-1)).toBe("There are more. Give a deeper path.");
});
