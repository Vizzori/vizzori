import { describe, expect, onTestFinished, test } from "vitest";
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
import { makeDatabase, NO_POSTGRES, through } from "./test-database.ts";
import { wireTo } from "./wire.ts";

describe.skipIf(NO_POSTGRES)("a database that is off", () => {
  test("ARCH-CORE-DATABASE: nothing new starts, what is under way may end, and then all goes on by itself", async () => {
    const { core: address } = await makeDatabase();
    const wire = await wireTo(address.reveal());
    const gone = new AbortController();
    const waited: string[] = [];
    const shift = await beginShift({
      address: through(address, wire.port),
      pauseMs: 20,
      signal: gone.signal,
      hear: (what) => waited.push(what),
    });
    onTestFinished(async () => {
      gone.abort();
      await shift.end();
    });
    const journal = journalOf(shift);
    let ends = (): void => {};
    const mayEnd = new Promise<void>((resolve) => (ends = resolve));
    const calls: string[] = [];
    const leadOne = async (subject: string): Promise<readonly Entry[]> => {
      const found = await journal.begin(
        {
          host: "code.example",
          repository: "4711",
          subject,
          version: "c0ffee",
          trigger: "round",
        },
        PLAYED_TERMS,
      );
      if (found.is !== "to lead") throw new Error(`it is ${found.is}`);
      const { task } = found;
      const begun = task.entries.map(({ entry }) => entry);
      const entries = [...begun];
      const { answer } = standInFor(CASES["all-well"]);
      const { door } = standIn((order) => {
        calls.push(order.name);
        return answer(order.run, entries);
      });
      return lead(
        {
          flows: [REVIEW],
          door: {
            ...door,
            listen: async (name, alive) => {
              await door.listen(name, alive);
              if (name.includes("/look.")) await mayEnd;
            },
          },
          write: async (more) => {
            const tag = await task.write(more);
            entries.push(...more);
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
    };

    const underWay = leadOne("pull-1");
    await expect.poll(() => calls.join()).toContain("T1/look.naming/1/");
    wire.cut();
    const waiting = leadOne("pull-2");
    await expect.poll(() => waited).toContain("the database");
    const before = [...calls];
    ends();
    await expect.poll(() => waited.length).toBeGreaterThan(5);
    expect(calls).toEqual(before);

    wire.mend();
    const both = await Promise.all([underWay, waiting]);
    expect(both.map((entries) => entries.at(-1))).toEqual([
      { kind: "closed", end: "ok" },
      { kind: "closed", end: "ok" },
    ]);
    expect(
      both
        .flat()
        .filter(
          (entry) => entry.kind === "ended" && entry.outcome.status === "lost",
        ),
    ).toEqual([]);
  });
});
