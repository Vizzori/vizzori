import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TOKEN, type Step } from "../model/fake.ts";
import { startStub, type Stub } from "../model/stub.ts";
import type { TestRepository } from "../think/repository.ts";
import { branchOf, emptyFolder, start, type Started } from "./command.ts";

/** An old pull request that adds a file with one line, and a bug that is known on it. */
export interface Old {
  readonly id: string;
  readonly repository: TestRepository;
  readonly entry: Readonly<Record<string, unknown>>;
}

export const SECRET = "The answer the reviewer must not see.";

export function oldPullRequest(id: string): Old {
  const repository = branchOf({}, { [`${id}.ts`]: `${id}();\n` });
  return {
    id,
    repository,
    entry: {
      id,
      repository: repository.folder,
      base: repository.git("rev-parse", "main"),
      head: repository.git("rev-parse", "my-branch"),
      bugs: [
        { path: `${id}.ts`, side: "new", from: 1, to: 1, failure: SECRET },
      ],
    },
  };
}

export interface ReplayDesk {
  readonly run: Stub;
  readonly folder: string;
  replay(...more: string[]): Started;
  /** Writes the set anew. JSON is YAML, too. */
  write(entries: readonly unknown[]): void;
  /** Names of the files with results, without the folder of the reviewer. */
  results(): readonly string[];
}

export async function replayDesk(
  steps: readonly Step[],
  entries: readonly unknown[],
): Promise<ReplayDesk> {
  const run = await startStub(steps);
  const folder = join(emptyFolder(), "set");
  mkdirSync(folder);
  const write = (list: readonly unknown[]): void =>
    writeFileSync(
      join(folder, "set.yaml"),
      JSON.stringify({ pullRequests: list }, null, 2),
    );
  write(entries);
  return {
    run,
    folder,
    write,
    replay: (...more) =>
      start(["review", "replay", "--set", folder, "--budget", "90", ...more], {
        folder: emptyFolder(),
        environment: {
          VIZZORI_MODEL_URL: run.url,
          VIZZORI_MODEL_TOKEN: TOKEN,
        },
      }),
    results: () => {
      const all = join(folder, "results");
      return readdirSync(all)
        .flatMap((reviewer) => readdirSync(join(all, reviewer)))
        .toSorted();
    },
  };
}
