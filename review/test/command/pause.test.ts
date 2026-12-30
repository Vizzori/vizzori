import { describe, expect, test, vi } from "vitest";
import { Key } from "../../src/access/access.ts";
import type { HostName } from "../host/dialects.ts";
import {
  READ_TOKEN,
  WRITE_TOKEN,
  type Asked,
  type FakeHost,
  type Reply,
} from "../host/fake-host.ts";
import {
  pullRequestDesk,
  type PullRequestDesk,
} from "../host/pull-request-desk.ts";
import { TOKEN } from "../model/names.ts";
import { PAUSE_OF_AN_HOUR, type Raw, type StubStep } from "../model/stub.ts";
import { DIVISION, findings, start, verdict, type Started } from "./command.ts";
import { PATIENCE_MS } from "../patience.ts";

const found = [findings(DIVISION), verdict("confirmed")];

const writes = ({ method }: Asked): boolean => method !== "GET";

const HOUR_MS = 3_600_000;

/** The host answers the first requests of this kind with these, and notes when each of them came. */
function refuses(
  host: FakeHost,
  which: (asked: Asked) => boolean,
  ...replies: readonly (() => Reply)[]
): readonly number[] {
  const times: number[] = [];
  host.trouble = (asked) => {
    if (!which(asked)) return undefined;
    times.push(performance.now());
    return replies[times.length - 1]?.();
  };
  return times;
}

const tooMany =
  (status: number, headers: Reply["headers"] = {}): (() => Reply) =>
  () => ({ status, headers, body: { message: "Slow down" } });

/** As another program of ours would start it: that one hears of a pause at once. */
function startHeard(desk: PullRequestDesk): Started & {
  readonly heard: readonly unknown[];
} {
  const heard: unknown[] = [];
  const started = start(["review", "--pull-request", desk.host.link], {
    folder: desk.folder,
    environment: desk.environment,
    hear: (message) => void heard.push(message),
  });
  return { ...started, heard };
}

describe("REVIEW-MESSAGE: a host that gets too many requests gets its pause, and then the message", () => {
  const inTwoSeconds = (): string => String(Math.ceil(Date.now() / 1_000) + 2);
  const cases: readonly (readonly [HostName, string, () => Reply])[] = [
    ["GitHub", "429", tooMany(429, { "retry-after": "2" })],
    ["GitHub", "403 with a pause", tooMany(403, { "retry-after": "2" })],
    [
      "GitHub",
      "403 with nothing left until a certain time",
      () =>
        tooMany(403, {
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": inTwoSeconds(),
        })(),
    ],
    ["GitLab", "429", tooMany(429, { "retry-after": "2" })],
    ["GitLab", "503 with a pause", tooMany(503, { "retry-after": "2" })],
  ];
  test.each(cases)("%s, %s", async (name, _answer, reply) => {
    const desk = await pullRequestDesk(name, found);
    const times = refuses(desk.host, writes, reply);

    const { code, out, err } = await desk.review();

    expect(code).toBe(0);
    expect(desk.message()).toContain(DIVISION.problem);
    const [refused = 0, written = 0] = times;
    expect(written - refused).toBeGreaterThanOrEqual(2_000);
    // Whoever waits for the command knows why. Once, although it is said in more than one process.
    expect(err.match(/The code host gets too many requests.*/g)).toEqual([
      expect.stringMatching(/needs a pause of [23] s\.$/),
    ]);
    // The review is paid for once.
    expect(desk.run.requests()).toHaveLength(2);
    expect(out).toContain(DIVISION.problem);
  });

  test("the model gets its whole pause, too, however short our own are", async () => {
    const slowDown: StubStep = {
      kind: "error",
      status: 429,
      retryAfterSeconds: 4,
    };
    const desk = await pullRequestDesk("GitHub", [slowDown, ...found]);
    const started = performance.now();

    const { code } = await desk.review();

    expect(code).toBe(0);
    expect(performance.now() - started).toBeGreaterThanOrEqual(4_000);
    expect(desk.run.requests()).toHaveLength(3);
  });

  test("the pull request is read after the pause as well", async () => {
    const desk = await pullRequestDesk("GitHub", found);
    const times = refuses(
      desk.host,
      ({ token }) => token === READ_TOKEN,
      tooMany(429, { "retry-after": "2" }),
    );

    const { code } = await desk.review();

    expect(code).toBe(0);
    expect((times[1] ?? 0) - (times[0] ?? 0)).toBeGreaterThanOrEqual(2_000);
  });

  test("who is refused again leaves it alone for longer", async () => {
    const desk = await pullRequestDesk("GitLab", found);
    const again = tooMany(429, { "retry-after": "1" });
    const [first, second, third] = await waited(desk, again, again);

    expect(second - first).toBeGreaterThanOrEqual(1_000);
    expect(third - second).toBeGreaterThanOrEqual(2_000);
    expect(desk.messages()).toHaveLength(1);
  });

  async function waited(
    desk: PullRequestDesk,
    ...replies: readonly (() => Reply)[]
  ): Promise<readonly [number, number, number]> {
    const times = refuses(desk.host, writes, ...replies);
    expect((await desk.review()).code).toBe(0);
    const [first = 0, second = 0, third = 0] = times;
    return [first, second, third];
  }
});

describe("ARCH-PAUSE-PASSED-ON: a pause that is too long is not waited for", () => {
  const long = tooMany(429, { "retry-after": "3600" });

  test("a paid review is printed, and the person hears when to come back", async () => {
    const desk = await pullRequestDesk("GitHub", found);
    const times = refuses(desk.host, writes, long, long);

    const { code, out, err } = await desk.review();

    expect(code).toBe(1);
    expect(out).toContain(DIVISION.problem);
    expect(out).toMatch(/^Record: /m);
    expect(err).toMatch(
      /The message was not written: the code host gets too many requests\. It needs a pause of 60 min\./,
    );
    expect(times).toHaveLength(1);
  });

  test.each([
    ["the key that writes", WRITE_TOKEN],
    ["the key that reads", READ_TOKEN],
  ])("%s has to pause: no agent starts", async (_name, key) => {
    const desk = await pullRequestDesk("GitLab", found);
    refuses(desk.host, ({ token }) => token === key, long, long);

    const { code, err } = await desk.review();

    expect(code).toBe(1);
    expect(err).toMatch(/The review did not happen: .*too many requests/);
    // GitLab is asked two things at the same moment, and none of them again.
    const asked = desk.host.asked().map(({ token, path }) => token + path);
    expect(asked).toEqual([...new Set(asked)]);
    expect(desk.run.requests()).toEqual([]);
    expect(desk.messages()).toEqual([]);
  });
});

describe("ARCH-PAUSE-PASSED-ON: whoever starts reviews hears of a pause while it lasts", () => {
  test("the code host asks for one, and does not say how long", async () => {
    const desk = await pullRequestDesk("GitHub", found);
    refuses(desk.host, writes, () => ({
      status: 403,
      body: { message: "You have exceeded a secondary rate limit." },
    }));
    const began = Date.now();
    const { process: running, ended, heard } = startHeard(desk);

    await vi.waitFor(() => expect(heard).toHaveLength(1), PATIENCE_MS);

    expect(running.exitCode).toBeNull();
    expect(heard).toEqual([
      {
        kind: "pause",
        asks: "the code host",
        key: new Key(WRITE_TOKEN).name,
        until: expect.any(Number),
      },
    ]);
    // GitHub wants a minute at least from who was not told.
    expect(untilOf(heard)).toBeGreaterThanOrEqual(began + 60_000);
    expect(untilOf(heard)).toBeLessThan(Date.now() + 61_000);

    // As the program tells it that started it.
    running.send("stop");

    const { code, out, err } = await ended;
    expect(code).toBe(1);
    expect(out).toContain(DIVISION.problem);
    expect(err).toContain("The message was not written: it was stopped.");
    expect(desk.messages()).toEqual([]);
  });

  test("the model asks for one, and the message says why there is no review", async () => {
    const desk = await pullRequestDesk("GitLab", [PAUSE_OF_AN_HOUR]);
    const { ended, heard } = startHeard(desk);

    const { code, err } = await ended;

    expect(code).toBe(1);
    const why = "the model gets too many requests.";
    expect(err).toContain(`The review did not happen: ${why}`);
    expect(desk.message()).toContain(`was not reviewed: ${why}`);
    expect(heard).toEqual([
      {
        kind: "pause",
        asks: "the model",
        // Whoever has several of them goes on with the others.
        key: new Key(TOKEN).name,
        until: expect.any(Number),
      },
    ]);
  });

  test("nobody can stop a queue for a year: a step that asks a model may have been taken over", async () => {
    const aYear: Raw = {
      ...PAUSE_OF_AN_HOUR,
      headers: { ...PAUSE_OF_AN_HOUR.headers, "retry-after": "31536000" },
    };
    const desk = await pullRequestDesk("GitHub", [aYear]);
    const { ended, heard } = startHeard(desk);

    await ended;

    expect(heard).toHaveLength(1);
    expect(untilOf(heard)).toBeGreaterThan(Date.now() + HOUR_MS / 2);
    expect(untilOf(heard)).toBeLessThanOrEqual(Date.now() + HOUR_MS);
  });
});

function untilOf([pause]: readonly unknown[]): number {
  return typeof pause === "object" && pause !== null && "until" in pause
    ? Number(pause.until)
    : Number.NaN;
}
