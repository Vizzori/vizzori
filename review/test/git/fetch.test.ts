import {
  chmodSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { Key } from "../../src/access/access.ts";
import { runGit } from "../../src/git/process.ts";
import { fetchInto } from "../../src/git/remote/fetch.ts";
import { divides, emptyFolder } from "../command/command.ts";
import { DIALECTS } from "../host/dialects.ts";
import { READ_TOKEN, startHost } from "../host/fake-host.ts";
import { GIT } from "../think/repository.ts";

test("ARCH-NO-EXECUTION: a hook in the folder of the fetched code does not run", async () => {
  const host = await startHost("GitHub", divides());
  const folder = emptyFolder();
  const { signal } = new AbortController();
  const fetchAs = (name: string) =>
    fetchInto(
      { folder, program: GIT },
      {
        url: `${host.url}/${DIALECTS.GitHub.git}`,
        key: new Key(READ_TOKEN),
      },
      [["refs/heads/my-branch", name]],
      signal,
    );
  expect(await fetchAs("refs/first")).toEqual({ ok: true });
  const hook = join(folder, "hooks", "reference-transaction");
  const ran = join(folder, "ran");
  mkdirSync(join(folder, "hooks"));
  writeFileSync(hook, "#!/bin/sh\ntouch ran\n");
  chmodSync(hook, 0o755);
  // Without the setting git runs it, so the test looks at a real danger.
  const args = ["update-ref", "refs/second", "refs/first"];
  await runGit({ program: GIT, folder, args, maxBytes: 10_000 }, signal);
  expect(existsSync(ran)).toBe(true);
  rmSync(ran);

  expect(await fetchAs("refs/third")).toEqual({ ok: true });

  expect(existsSync(ran)).toBe(false);
});
