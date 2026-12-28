import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { TOKEN } from "../model/names.ts";
import {
  startStub,
  type Say,
  type Stub,
  type StubStep,
} from "../model/stub.ts";
import type { TestRepository } from "../think/repository.ts";
import {
  branchOf,
  DIVISION,
  emptyFolder,
  start,
  verdict,
  type Started,
} from "./command.ts";

export interface Old {
  readonly id: string;
  readonly repository: TestRepository;
  readonly entry: Readonly<Record<string, unknown>>;
}

export const SECRET = "The answer the reviewer must not see.";

/** It adds a file with so many lines, of which no two are the same. Its bug is on the first one. */
export function oldPullRequest(
  id: string,
  lines = 1,
  text = Array.from({ length: lines }, (_, at) => `${id}(${at || ""});\n`),
): Old {
  const repository = branchOf({}, { [`${id}.ts`]: text.join("") });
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

/** A finding in an old pull request, on its first line if nothing else is said. */
export const about = (id: string, more: object = {}): object => ({
  ...DIVISION,
  path: `${id}.ts`,
  from_line: 1,
  to_line: 1,
  ...more,
});

/** What the model says about each note of the list: is it the same defect as the finding? */
export const same = (...words: readonly string[]): Say => ({
  kind: "answer",
  parts: [
    {
      text: JSON.stringify({
        answers: words.map((word, at) => ({
          number: at + 1,
          why: "As the test says.",
          same: word,
        })),
      }),
    },
  ],
  tokens: { input: 1_000, output: 100 },
});

export interface ReplayDesk {
  readonly run: Stub;
  readonly folder: string;
  replay(...more: string[]): Started;
  /** Writes the set anew. JSON is YAML, too. */
  write(entries: readonly unknown[]): void;
  /** Names of the files with results, without the folder of the reviewer. */
  results(): readonly string[];
  /** What waits for a person, or was decided by one. Nothing when the file is not there. */
  marks(): string;
  /** Does what a person does with the file. */
  mark(change: (text: string) => string): void;
  /** Writes a verdict into the first mark, as a person does. */
  decide(verdict: string): void;
}

/**
 * The second agent confirms every finding and costs nothing, unless `verdicts` says something else.
 * Its requests are not among the steps, so a test about the replay need not speak of them.
 */
export async function replayDesk(
  steps: readonly StubStep[],
  entries: readonly unknown[],
  verdicts: readonly StubStep[] = [],
): Promise<ReplayDesk> {
  const left = [...verdicts];
  const run = await startStub(steps, (body) =>
    body.includes('"verdict"')
      ? (left.shift() ??
        verdict("confirmed", { tokens: { input: 0, output: 0 } }))
      : undefined,
  );
  const folder = join(emptyFolder(), "set");
  mkdirSync(folder);
  const marks = join(folder, "marks.yaml");
  const write = (list: readonly unknown[]): void =>
    writeFileSync(
      join(folder, "set.yaml"),
      JSON.stringify({ pullRequests: list }, null, 2),
    );
  const mark = (change: (text: string) => string): void => {
    const text = readFileSync(marks, "utf8");
    const changed = change(text);
    if (changed === text) throw new Error(`nothing changed in ${text}`);
    writeFileSync(marks, changed);
  };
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
    marks: () => (existsSync(marks) ? readFileSync(marks, "utf8") : ""),
    mark,
    decide: (verdict) =>
      mark((text) =>
        text.replace(/^ {2}verdict:.*$/m, `  verdict: ${verdict}`),
      ),
    results: () => {
      const all = join(folder, "results");
      return readdirSync(all)
        .flatMap((reviewer) => readdirSync(join(all, reviewer)))
        .filter((name) => name !== "compared")
        .toSorted();
    },
  };
}
