import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, onTestFinished, test } from "vitest";
import { CASES, playCase } from "../../src/decider/review/cases.ts";
import { contentsOf } from "../../src/decider/review/contents.ts";
import { branchOf, type Entry } from "../../src/flow/journal.ts";
import { ENTRY } from "../../src/journal/entries.ts";
import { objectOf } from "../../src/shape/shape.ts";
import {
  makeDatabase,
  NO_POSTGRES,
  using,
  type TestDatabase,
} from "./test-database.ts";

const CORE = fileURLToPath(new URL("core-process.ts", import.meta.url));

/** What it printed, or that it was killed. */
function core(
  { core: address }: TestDatabase,
  environment: Readonly<Record<string, string>>,
): Promise<string> {
  const child = spawn(process.execPath, [CORE], {
    env: {
      PATH: process.env["PATH"] ?? "",
      DATABASE: address.reveal(),
      ...environment,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  let out = "";
  child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString("utf8")));
  return new Promise((resolve) => {
    child.on("close", (code, signal) =>
      resolve(code === 0 ? out : `killed ${signal ?? code}`),
    );
  });
}

const ROW = objectOf({ entry: ENTRY });

const entriesIn = ({ owner }: TestDatabase): Promise<readonly Entry[]> =>
  using(owner, async (database) => {
    const rows = await database.ask(
      "select entry from core.entries order by task, number",
    );
    return rows.filter((row) => ROW.holds(row)).map(({ entry }) => entry);
  });

/** The branches whose work came to an end, each as often as it did. */
const doneIn = (entries: readonly Entry[]): readonly string[] =>
  entries.flatMap((entry) =>
    entry.kind === "ended" && !isLost(entry) ? [branchOf(entry.run)] : [],
  );

const isLost = (entry: Entry): boolean =>
  entry.kind === "ended" && entry.outcome.status === "lost";

/** What went wrong when the core was killed there and another one went on. */
async function problemsWhen(
  killed: "before" | "after",
  at: number,
  folder: string,
): Promise<string[]> {
  const database = await makeDatabase();
  const STARTS = join(folder, `${killed}-${at}`);
  const problems: string[] = [];
  const expectThat = (holds: boolean, what: string): void => {
    if (!holds) problems.push(`${killed} write ${at}: ${what}`);
  };
  const first = await core(database, { STARTS, KILLED: killed, AT: `${at}` });
  const left = await entriesIn(database);
  const second = await core(database, { STARTS });
  const whole = await entriesIn(database);
  const starts = readFileSync(STARTS, "utf8").trimEnd().split("\n");

  expectThat(first.startsWith("killed"), `it was not killed: ${first}`);
  expectThat(!second.startsWith("killed"), `the other one failed: ${second}`);
  expectThat(
    JSON.stringify(whole.slice(0, left.length)) === JSON.stringify(left),
    "what was written before is not there any more",
  );
  expectThat(new Set(starts).size === starts.length, "a run began twice");
  // A run that was lost comes once more. One that had ended does not, so nobody pays it twice.
  expectThat(
    doneIn(whole).toSorted().join() === doneIn(PLAYED).toSorted().join(),
    `this came to an end: ${doneIn(whole).join(", ")}`,
  );
  expectThat(
    starts.length <= doneIn(PLAYED).length + whole.filter(isLost).length,
    "more runs began than were lost",
  );
  expectThat(
    whole.filter(({ kind }) => kind === "closed").length === 1,
    "it did not end once",
  );
  expectThat(
    contentsOf(whole).shown.join() === contentsOf(PLAYED).shown.join(),
    "the message shows something else",
  );
  return problems;
}

const PLAYED = playCase(CASES["all-well"]).journal;
/** Each of them starts two programs. */
const AT_ONCE = 4;

describe.skipIf(NO_POSTGRES)("a core that is killed", () => {
  test.each(["before", "after"] as const)(
    "ARCH-CORE-RESTART: killed %s any write, the next core goes on where it was",
    async (killed) => {
      const folder = mkdtempSync(join(tmpdir(), "vizzori-killed-"));
      onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
      const writes = Number(
        await core(await makeDatabase(), { STARTS: join(folder, "all") }),
      );
      expect(writes).toBeGreaterThan(5);
      const points = Array.from({ length: writes }, (_, at) => at + 1);
      const problems: string[] = [];
      while (points.length > 0)
        problems.push(
          ...(
            await Promise.all(
              points
                .splice(0, AT_ONCE)
                .map((at) => problemsWhen(killed, at, folder)),
            )
          ).flat(),
        );
      expect(problems).toEqual([]);
    },
  );
});
