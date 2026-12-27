import { rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { HOSTS } from "../host/dialects.ts";
import { VIZZORI } from "../host/fake-host.ts";
import { pullRequestDesk } from "../host/pull-request-desk.ts";
import { DIVISION, findings, verdict } from "./command.ts";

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
    expect(message).toContain(
      "The review did not happen: its record cannot be stored.",
    );
    expect(message).not.toMatch(/no findings|ENOENT|vizzori-command-/i);
  });

  test("Ctrl+C leaves the message as it was", async () => {
    const desk = await pullRequestDesk(name, [
      { kind: "nothing", then: "silence" },
    ]);
    const body = "<!-- vizzori: review -->\nThe one before.";
    desk.host.state.comments.push({ id: 1, author: VIZZORI, body });
    const { process: running, ended } = desk.start();
    await vi.waitFor(() => expect(desk.run.requests()).toHaveLength(1), 10_000);

    running.kill("SIGINT");

    const { code, err } = await ended;
    expect(code).toBe(1);
    expect(err).toContain("The review did not happen: it was stopped.");
    expect(desk.messages()).toEqual([body]);
  });
});
