import { expect, test } from "vitest";
import { makeRepository } from "./repository.ts";

test("a link that was replaced by a file, or lies on another branch, does not come back", () => {
  const repository = makeRepository();
  const modes = (): string[] =>
    repository
      .git("ls-tree", "HEAD")
      .split("\n")
      .map((line) => line.replace(/^(\d+) .*\t/, "$1 "));
  repository.write({ "a.ts": "one\n" });
  repository.commit();
  repository.git("switch", "--quiet", "--create", "branch");
  repository.link("b.ts", "a.ts");
  repository.commit();
  repository.write({ "c.ts": "one\n" });
  repository.commit();
  expect(modes()).toEqual(["100644 a.ts", "120000 b.ts", "100644 c.ts"]);

  repository.git("switch", "--quiet", "main");
  repository.write({ "d.ts": "one\n" });
  repository.commit();
  expect(modes()).toEqual(["100644 a.ts", "100644 d.ts"]);

  repository.git("switch", "--quiet", "branch");
  repository.git("rm", "--quiet", "--force", "b.ts");
  repository.commit();
  expect(modes()).toEqual(["100644 a.ts", "100644 c.ts"]);
  repository.link("b.ts", "a.ts");
  repository.commit();
  repository.git("rm", "--quiet", "--force", "b.ts");
  repository.write({ "b.ts": "two\n" });
  repository.commit();
  expect(modes()).toEqual(["100644 a.ts", "100644 b.ts", "100644 c.ts"]);
});
