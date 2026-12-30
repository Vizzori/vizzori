import { readdirSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { HOSTS } from "../host/dialects.ts";
import { VIZZORI } from "../host/fake-host.ts";
import { pullRequestDesk } from "../host/pull-request-desk.ts";
import { DIVISION, findings, recordNamedIn, verdict } from "./command.ts";
import { WINDOWS } from "../windows.ts";

const found = [findings(DIVISION), verdict("confirmed")];

describe.each(HOSTS)("%s: the message, when something breaks", (name) => {
  test("a hiccup of the host costs nothing", async () => {
    const desk = await pullRequestDesk(name, found);
    const seen = new Set<string>();
    desk.host.trouble = ({ method, path }) => {
      const first = !seen.has(method + path);
      seen.add(method + path);
      return first ? { status: 502, body: "Bad gateway" } : undefined;
    };

    const { code } = await desk.review();

    expect(code).toBe(0);
    expect(desk.messages()).toHaveLength(1);
    expect(desk.run.requests()).toHaveLength(2);
  });

  test("REVIEW-MESSAGE: a message that was written although no answer came is not written twice", async () => {
    const desk = await pullRequestDesk(name, found);
    let times = 0;
    desk.host.trouble = ({ method }, carryOut) => {
      if (method !== "POST" || times++ > 0) return undefined;
      carryOut();
      return "hang up";
    };

    const { code } = await desk.review();

    expect(code).toBe(0);
    expect(desk.messages()).toHaveLength(1);
  });

  test("a review whose message cannot be written is not lost, and is no success", async () => {
    const desk = await pullRequestDesk(name, found);
    const writes = ({ method }: { method: string }): boolean =>
      method !== "GET";
    desk.host.trouble = (asked) =>
      writes(asked) ? { status: 403, body: "locked" } : undefined;

    const { code, out, err } = await desk.review();

    expect(code).toBe(1);
    expect(out).toContain(DIVISION.problem);
    expect(out).toMatch(/^Record: /m);
    expect(err).toMatch(/The message was not written: .* does not allow it/);
    // To ask again would change nothing.
    expect(desk.host.asked().filter(writes)).toHaveLength(1);
  });

  test("ARCH-RUN-RECORD: a review without a record did not happen, and the message says that", async () => {
    const desk = await pullRequestDesk(name, [
      { ...findings(), delayMs: 1_000 },
    ]);
    const { ended } = desk.start();
    await vi.waitFor(() => expect(desk.run.requests()).toHaveLength(1), 10_000);

    rmSync(join(desk.state, "runs"), { recursive: true });

    expect((await ended).code).toBe(1);
    const [message = ""] = desk.messages();
    expect(message).toContain("the review did not happen.");
    expect(message).toContain("its record cannot be stored.");
    expect(message).not.toMatch(/no findings|ENOENT|vizzori-command-/i);
  });

  test("a command that is killed does not go on asking the model", async () => {
    const desk = await pullRequestDesk(name, [
      { kind: "nothing", then: "silence" },
    ]);
    const { process: running } = desk.start();
    await vi.waitFor(() => expect(desk.run.requests()).toHaveLength(1), 15_000);

    running.kill("SIGKILL");

    await vi.waitFor(() => expect(desk.run.waiting()).toBe(0), 10_000);
    expect(desk.run.requests()).toHaveLength(1);
    expect(desk.messages()).toEqual([]);
  });

  test.runIf(WINDOWS)(
    "a command that is killed leaves an empty record with the name of an unfinished one (only on Windows: elsewhere the review writes it)",
    async () => {
      const desk = await pullRequestDesk(name, [
        { kind: "nothing", then: "silence" },
      ]);
      const { process: running } = desk.start();
      await vi.waitFor(
        () => expect(desk.run.requests()).toHaveLength(1),
        15_000,
      );

      running.kill("SIGKILL");

      await vi.waitFor(() => expect(desk.run.waiting()).toBe(0), 10_000);
      const runs = join(desk.state, "runs");
      const [file = "", ...others] = readdirSync(runs);
      expect(others).toEqual([]);
      expect(file).toMatch(/\.json\.unfinished$/);
      expect(readFileSync(join(runs, file), "utf8")).toBe("");
    },
  );

  test.skipIf(WINDOWS)(
    "ARCH-RUN-RECORD: a command that is killed leaves the record of its review (not on Windows: the system ends the review with it)",
    async () => {
      const desk = await pullRequestDesk(name, [
        { kind: "nothing", then: "silence" },
      ]);
      const { process: running } = desk.start();
      await vi.waitFor(
        () => expect(desk.run.requests()).toHaveLength(1),
        15_000,
      );

      running.kill("SIGKILL");

      const runs = join(desk.state, "runs");
      await vi.waitFor(() => {
        const [file = ""] = readdirSync(runs);
        expect(
          JSON.parse(readFileSync(join(runs, file), "utf8")),
        ).toMatchObject({
          outcome: { kind: "stopped", by: "cancelled" },
        });
      }, 10_000);
      expect(desk.messages()).toEqual([]);
    },
  );

  test("what the person asked for reaches the process that reviews", async () => {
    const desk = await pullRequestDesk(name, found);

    const ended = await desk.review("--record=here.json", "--time-limit=30");

    expect(ended.code).toBe(0);
    const { file, record } = recordNamedIn(ended);
    expect(basename(file)).toBe("here.json");
    expect(readdirSync(desk.folder)).toEqual(["here.json"]);
    expect(record).toMatchObject({ settings: { limits: { timeMs: 30_000 } } });
  });

  test.skipIf(WINDOWS)(
    "Ctrl+C leaves the message as it was (not on Windows: no program can press Ctrl+C there)",
    async () => {
      const desk = await pullRequestDesk(name, [
        { kind: "nothing", then: "silence" },
      ]);
      const body = "<!-- vizzori: review -->\nThe one before.";
      desk.host.state.comments.push({ id: 1, author: VIZZORI, body });
      const { process: running, ended } = desk.start();
      await vi.waitFor(
        () => expect(desk.run.requests()).toHaveLength(1),
        10_000,
      );

      running.kill("SIGINT");

      const { code, out, err } = await ended;
      expect(code).toBe(1);
      // Once, although more than one process knows it.
      expect(err.match(/The review did not happen: .*/g)).toEqual([
        "The review did not happen: it was stopped.",
      ]);
      // What it cost until then is not lost.
      expect(recordNamedIn({ code, out, err }).record).toMatchObject({
        outcome: { kind: "stopped", by: "cancelled" },
      });
      expect(desk.messages()).toEqual([body]);
    },
  );
});
