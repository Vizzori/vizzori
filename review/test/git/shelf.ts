import { utimesSync } from "node:fs";
import { join } from "node:path";
import { Key } from "../../src/access/access.ts";
import { cleanFetched } from "../../src/git/kept/clean.ts";
import { runGit } from "../../src/git/process.ts";
import { fetchInto } from "../../src/git/remote/fetch.ts";
import { divides, emptyFolder } from "../command/command.ts";
import { DIALECTS } from "../host/dialects.ts";
import { READ_TOKEN, startHost } from "../host/fake-host.ts";
import { GIT, type TestRepository } from "../think/repository.ts";
import { PATIENCE_MS } from "../patience.ts";

const { signal } = new AbortController();
export const HOUR_MS = 60 * 60_000;
export const DAY_MS = 24 * HOUR_MS;

/** A folder for the code of one project, and what is done with it. */
export async function shelf(repository: TestRepository = divides()) {
  const host = await startHost("GitHub", repository);
  const folder = join(emptyFolder(), "shop");
  const url = `${host.url}/${DIALECTS.GitHub.git}`;
  return {
    folder,
    url,
    fetch: (
      name: string,
      { limitMs = PATIENCE_MS, from = "refs/heads/my-branch", at = url } = {},
    ) =>
      fetchInto(
        {
          folder,
          program: {
            ...GIT,
            outside: { ...GIT.outside, fetchLimitMs: limitMs },
          },
        },
        { url: at, key: new Key(READ_TOKEN) },
        [[from, name]],
        signal,
      ),
    clean: () =>
      cleanFetched(
        { folder, program: GIT },
        new Date(Date.now() - 90 * DAY_MS),
        signal,
      ),
    has: async (name: string): Promise<boolean> => {
      const args = ["--git-dir=.", "cat-file", "-e", name];
      const answer = await runGit(
        { program: GIT, folder, args, maxBytes: 10_000 },
        signal,
      );
      return answer.kind === "ended" && answer.exit === 0;
    },
    /** As if this name had been fetched some time ago. */
    age: (name: string, ms: number): void =>
      setAge(join(folder, "fetched", name), ms),
  };
}

export function setAge(file: string, ms: number): void {
  const then = new Date(Date.now() - ms);
  utimesSync(file, then, then);
}
