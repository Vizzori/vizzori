import { appendFileSync } from "node:fs";
import { env, exit, kill, pid, stdout } from "node:process";
import { Key } from "../../src/access/access.ts";
import { lead } from "../../src/decider/lead.ts";
import {
  CASES,
  PLAYED_TERMS,
  standInFor,
} from "../../src/decider/review/cases.ts";
import { REVIEW } from "../../src/decider/review/flow.ts";
import type { Entry } from "../../src/flow/journal.ts";
import { OUTCOME } from "../../src/journal/entries.ts";
import { journalOf } from "../../src/journal/journal.ts";
import { beginShift } from "../../src/journal/postgres/shift.ts";
import { standIn } from "../decider/stand-in.ts";

/**
 * A core as a program of its own, so that it can be killed as one. Those who do the work live in it
 * and die with it. It says how often it wrote, once the task is over.
 */
const { DATABASE = "", STARTS = "", KILLED = "", AT = "0" } = env;

const shift = await beginShift({
  address: new Key(DATABASE),
  pauseMs: 20,
  signal: AbortSignal.timeout(15_000),
  hear: () => {},
});
const found = await journalOf(shift).begin(
  {
    host: "code.example",
    repository: "4711",
    subject: "pull-42",
    version: "c0ffee",
    trigger: "round",
  },
  PLAYED_TERMS,
);
if (found.is === "over") {
  // Killed after its last write. There is nothing left to do.
  await shift.end();
  stdout.write("0");
  exit(0);
}
if (found.is !== "to lead") throw new Error(`it is ${found.is}`);
const { task } = found;
const begun = task.entries.map(({ entry }) => entry);
const journal: Entry[] = [...begun];
const { answer } = standInFor(CASES["all-well"]);
const { door } = standIn((order) => {
  appendFileSync(STARTS, `${order.name}\n`);
  return answer(order.run, journal);
});

const diesNow = async (): Promise<void> => {
  kill(pid, "SIGKILL");
  await new Promise(() => {});
};

let writes = 0;
await lead(
  {
    flows: [REVIEW],
    door,
    write: async (entries) => {
      writes += 1;
      if (KILLED === "before" && writes === Number(AT)) await diesNow();
      const tag = await task.write(entries);
      journal.push(...entries);
      if (KILLED === "after" && writes === Number(AT)) await diesNow();
      return tag;
    },
    fits: (value) => OUTCOME.holds(value),
    leads: shift.leads,
    alive: () => {},
    graceMs: 1_000,
    answerMs: 1_000,
  },
  task,
).ended;
await shift.end();
stdout.write(String(writes));
