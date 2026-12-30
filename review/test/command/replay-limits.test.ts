import { rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, inject, test, vi } from "vitest";
import { PAUSE_OF_AN_HOUR, wire, type StubStep } from "../model/stub.ts";
import { findings } from "./command.ts";
import { pressCtrlC } from "./ctrl-c.ts";
import { oldPullRequest, replayDesk } from "./replay-desk.ts";
import { PATIENCE_MS } from "../patience.ts";

describe("REVIEW-LIMITS: a replay spends no more than it was given", () => {
  const two = () => [
    oldPullRequest("apples").entry,
    oldPullRequest("pears").entry,
  ];

  test("no run begins that could go over the budget", async () => {
    const desk = await replayDesk([findings(), findings()], two());

    const { code, out, err } = await desk.replay("--budget", "3", "--runs", "1")
      .ended;

    expect(code).toBe(1);
    expect(err).toMatch(/not complete: .*budget of \$3\.00/);
    expect(out).toContain("1 of 2 runs happened.");
    expect(desk.run.requests()).toHaveLength(1);
  });

  test("the one with fewer runs comes first", async () => {
    const desk = await replayDesk(
      [findings(), { kind: "refusal" }, findings()],
      two(),
    );

    await desk.replay("--runs", "1").ended;
    const { out } = await desk.replay("--budget", "3", "--runs", "2").ended;

    expect(out).toContain("apples: 1 of 2 runs");
    expect(out).toContain("pears: 1 of 2 runs");
  });

  test("a run whose price nobody knows counts with all it may cost", async () => {
    const broken = wire({ input_tokens: "many", output_tokens: 1 });
    const desk = await replayDesk(
      [broken, broken, broken, broken, findings()],
      two(),
    );

    const { err } = await desk.replay("--budget", "5.99", "--runs", "1").ended;

    // Each may have cost $0.64, and $2 of the $3 are for the first agent: a fourth could go over that.
    expect(err).toContain("did not happen: it reached its limit of $3.00");
    expect(err).toContain("at least $0.0000");
    expect(err).toContain("budget of $5.99");
    expect(desk.run.requests()).toHaveLength(3);
  });

  const closed: readonly (readonly [string, StubStep, string])[] = [
    ["the money is spent", { kind: "error", status: 402 }, "money"],
    ["the pass is closed", { kind: "error", status: 403 }, "token"],
    [
      "ARCH-PAUSE-PASSED-ON: the model asks for a pause longer than a run",
      PAUSE_OF_AN_HOUR,
      "the model gets too many requests",
    ],
  ];
  test.each(closed)(
    "%s: the next pull request is not tried",
    async (_name, step, why) => {
      const desk = await replayDesk([step, findings()], two());

      const { code, err } = await desk.replay("--runs", "1").ended;

      expect(code).toBe(1);
      expect(err).toMatch(new RegExp(`not complete: .*${why}`));
      expect(desk.run.requests()).toHaveLength(1);
    },
  );

  test.skipIf(!inject("hearsCtrlC"))(
    "Ctrl+C ends the run and begins no other (not where the tests were told to ignore it)",
    async () => {
      const desk = await replayDesk(
        [findings(), { kind: "nothing", then: "silence" }, findings()],
        two(),
      );
      const { process: running, ended } = desk.replay("--runs", "2");
      await vi.waitFor(
        () => expect(desk.run.requests()).toHaveLength(2),
        PATIENCE_MS,
      );

      await pressCtrlC(running);

      const { code, out, err } = await ended;
      expect(code).toBe(1);
      expect(err).toContain("not complete: it was stopped");
      expect(out).toContain("1 of 4 runs happened.");
      expect(desk.run.requests()).toHaveLength(2);
    },
  );

  test("a place for results that is gone ends the replay", async () => {
    const slow: StubStep = {
      kind: "answer",
      parts: [{ text: '{"findings":[]}' }],
      delayMs: 700,
    };
    const desk = await replayDesk([slow, findings()], two());
    const { ended } = desk.replay("--runs", "1");
    await vi.waitFor(
      () => expect(desk.run.requests()).toHaveLength(1),
      PATIENCE_MS,
    );

    rmSync(join(desk.folder, "results"), { recursive: true });

    const { code, err } = await ended;
    expect(code).toBe(1);
    expect(err).toContain("its record cannot be stored");
    expect(desk.run.requests()).toHaveLength(1);
  });
});
