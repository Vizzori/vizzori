import { expect, test } from "vitest";
import { findings, verdict } from "./command.ts";
import { about, oldPullRequest, replayDesk, same } from "./replay-desk.ts";

test("REVIEW-REPLAY: only a confirmed finding is counted, compared and shown to a person", async () => {
  const other = about("apples", { problem: "Other words.", severity: "low" });
  const desk = await replayDesk(
    [findings(other, about("apples")), findings(about("apples")), same("yes")],
    [oldPullRequest("apples").entry],
    [verdict("refuted"), verdict("unsure"), verdict("confirmed")],
  );

  const { code, out, err } = await desk.replay("--runs", "2").ended;

  expect(code).toBe(0);
  expect(err).toContain("run 1 of 2: 0 findings, 2 not confirmed, $");
  expect(out).toContain("apples: 2 of 2 runs, findings 0, 1; 1 known bug\n");
  expect(out).toContain(
    "The second agent looked at 3 proposed findings: 1 confirmed, 1 refuted, 1 unsure.\n",
  );
  expect(out).toContain("bug 1, apples.ts:1: missed, in 1 of 2 runs\n");
  expect(desk.marks()).toBe("");

  const again = await desk.replay("--runs", "2").ended;

  expect(again.out).toContain("looked at 3 proposed findings: ");
  expect(desk.run.requests()).toHaveLength(3);
});

test("REVIEW-LIMITS: a pass that closes while a finding is verified ends the replay", async () => {
  const pears = oldPullRequest("pears");
  const desk = await replayDesk(
    [
      findings(about("apples"), about("apples", { problem: "Other words." })),
      findings(),
    ],
    [oldPullRequest("apples").entry, pears.entry],
    [verdict("confirmed"), { kind: "error", status: 403 }],
  );

  const { code, out, err } = await desk.replay("--runs", "1").ended;

  expect(code).toBe(1);
  expect(err).toContain(
    "not complete: the other side did not accept the token",
  );
  expect(out).toContain("1 of 2 runs happened.");
  expect(desk.run.requests()).toHaveLength(1);
});

test("REVIEW-MISSING: a replay says in how many runs the reviewer lacked something, and what", async () => {
  const missing = [{ why: "Nobody says why.", path: null, what: "intent" }];
  const lacking = {
    kind: "answer",
    parts: [{ text: JSON.stringify({ findings: [], missing }) }],
  } as const;
  const desk = await replayDesk(
    [lacking, findings()],
    [oldPullRequest("apples").entry],
  );

  const { out } = await desk.replay("--runs", "2").ended;

  expect(out).toContain(
    "In 1 of 2 runs the reviewer lacked something: 1 intent.\n",
  );
});
