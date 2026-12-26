import { expect, test } from "vitest";
import { makeRepository, toolsAt } from "./repository.ts";

test("read_file numbers the lines and says which part it shows", async () => {
  const repository = makeRepository();
  repository.write({ "a.ts": "one\r\ntwo\nthree\n", "empty.ts": "" });
  const call = await toolsAt(repository.folder, repository.commit());

  expect((await call("read_file", { path: "./a.ts" })).text).toBe(
    "a.ts, lines 1-3 of 3\n1\tone\n2\ttwo\n3\tthree",
  );
  expect(
    (await call("read_file", { path: "a.ts", from_line: 2, to_line: 2 })).text,
  ).toBe("a.ts, lines 2-2 of 3\n2\ttwo");
  expect(await call("read_file", { path: "a.ts", from_line: 4 })).toEqual({
    ok: false,
    text: "a.ts has 3 lines. Lines 4 to the end are not there.",
  });
  expect((await call("read_file", { path: "empty.ts" })).text).toBe(
    "empty.ts is empty.",
  );
});

test("read_file shows a long file in parts and shortens a long line", async () => {
  const repository = makeRepository();
  repository.write({
    "long.ts": Array.from(
      { length: 1500 },
      (_, line) => `line ${line + 1}`,
    ).join("\n"),
    "wide.js": `${"x".repeat(5000)}\n`,
  });
  const call = await toolsAt(repository.folder, repository.commit());

  const long = await call("read_file", { path: "long.ts" });
  const rest = await call("read_file", { path: "long.ts", from_line: 1001 });
  const wide = await call("read_file", { path: "wide.js" });

  expect(long.text).toMatch(/^long\.ts, lines 1-1000 of 1500\n/);
  expect(long.text).toMatch(/\n1000\tline 1000$/);
  expect(rest.text).toMatch(/^long\.ts, lines 1001-1500 of 1500\n/);
  expect(wide.text).toContain("[3000 more characters]");
  expect(wide.text.length).toBeLessThan(2100);
});

test("read_file says what it cannot show", async () => {
  const repository = makeRepository();
  repository.write({
    "logo.png": Buffer.from([137, 80, 0, 1]),
    "src/a.ts": "one\n",
  });
  repository.write({ "data.csv": Buffer.alloc(6_000_000, "a") });
  repository.submodule("vendor");
  const call = await toolsAt(repository.folder, repository.commit());

  expect((await call("read_file", { path: "logo.png" })).text).toBe(
    "logo.png is a binary file of 4 bytes. It is not shown.",
  );
  expect((await call("read_file", { path: "data.csv" })).text).toBe(
    "data.csv has 6000000 bytes, too many to read.",
  );
  expect((await call("read_file", { path: "src" })).text).toBe(
    "src is a folder. Use list_files to see what is in it.",
  );
  expect((await call("read_file", { path: "vendor" })).text).toBe(
    "vendor is a submodule. Its files are in another repository and cannot be read.",
  );
});
