import { afterEach, describe, expect, test, vi } from "vitest";
import { connectionOf, type Surroundings } from "../../src/command/answer.ts";
import { askModel, type ModelConnection } from "../../src/model/ask.ts";
import type { RunMeter } from "../../src/model/meter.ts";
import type { Pause } from "../../src/pause/pause.ts";
import type { Question } from "../../src/model/question.ts";
import { modelTable } from "../../src/model/prices.ts";
import { MODELS } from "../reviewer/release.ts";
import { fakeModel, meterOf, say, type Step } from "./fake.ts";
import { MODEL, TOKEN } from "./names.ts";
import { wire } from "./stub.ts";

const QUESTION: Question = {
  model: MODEL,
  effort: "medium",
  maxTokens: 1_000,
  system: "You review code.",
  tools: [],
  answerSchema: { type: "object" },
  messages: [{ kind: "task", texts: ["Review the change."] }],
};

const NOBODY: Surroundings = {
  folder: ".",
  environment: {},
  home: ".",
  cancel: new AbortController().signal,
  tell: () => undefined,
  onPause: () => undefined,
  program: "",
  handOn: () => undefined,
};

const ask = (connection: ModelConnection, meter: RunMeter = meterOf()) =>
  askModel(connection, QUESTION, meter);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("ARCH-GATEWAY-RETRIES: what can pass is tried again", () => {
  test("a rate limit is waited out", async () => {
    const { run, connection } = await fakeModel([
      { kind: "error", status: 429, retryAfterSeconds: 1 },
      say("done"),
    ]);
    const meter = meterOf();
    const started = performance.now();

    const reply = await ask(connection, meter);

    expect(reply).toMatchObject({ kind: "answered", answer: { text: "done" } });
    expect(performance.now() - started).toBeGreaterThanOrEqual(1_000);
    expect(run.requests()).toHaveLength(2);
    expect(meter.attempts()).toMatchObject([
      { end: "try again", waitedMs: 0 },
      { end: "answered", waitedMs: 1_000 },
    ]);
  });

  const passing: Readonly<Record<string, Step>> = {
    "a failure of the server": { kind: "error", status: 500 },
    "a server with too much to do": { kind: "error", status: 529 },
    "a gateway that cannot reach the model": {
      kind: "raw",
      status: 502,
      body: "bad gateway",
    },
    "a connection cut before the answer": { kind: "nothing", then: "cut" },
    "a connection that stays silent": { kind: "nothing", then: "silence" },
    "an answer that is cut": { ...say("half of it"), breaksOff: "cut" },
    "an answer that falls silent": {
      ...say("half of it"),
      breaksOff: "silence",
    },
    "an answer that ends in an error": {
      ...say("half of it"),
      breaksOff: "overloaded",
    },
    "a page instead of an answer": {
      kind: "raw",
      status: 200,
      headers: { "content-type": "text/html" },
      body: "<h1>Welcome</h1>",
    },
  };
  test.each(Object.entries(passing))("%s", async (_name, step) => {
    const { run, connection } = await fakeModel([step, say("done")], {
      silenceLimitMs: 300,
    });

    expect(await ask(connection)).toMatchObject({
      kind: "answered",
      answer: { text: "done" },
    });
    expect(run.requests()).toHaveLength(2);
  });

  test("each pause is longer, and the number of attempts is an end", async () => {
    const down: Step = { kind: "error", status: 500 };
    const { run, connection } = await fakeModel([down, down, down, down], {
      attempts: 4,
    });
    const meter = meterOf();

    expect(await ask(connection, meter)).toMatchObject({
      kind: "failed",
      reason: "no answer",
    });
    expect(run.requests()).toHaveLength(4);
    expect(meter.attempts().map(({ waitedMs }) => waitedMs)).toEqual([
      0, 10, 20, 40,
    ]);
  });

  test("being turned away is free, so it is borne longer than what may cost something", async () => {
    const busy: Step = { kind: "error", status: 529 };
    const patience = { attempts: 6, paidAttempts: 2 };
    const free = await fakeModel(
      [busy, busy, busy, busy, busy, say("done")],
      patience,
    );

    expect(await ask(free.connection)).toMatchObject({ kind: "answered" });
    expect(free.run.requests()).toHaveLength(6);

    const half: Step = { ...say("half of it"), breaksOff: "overloaded" };
    const paid = await fakeModel(
      [busy, half, busy, half, say("done")],
      patience,
    );

    expect(await ask(paid.connection)).toMatchObject({
      kind: "failed",
      reason: "no answer",
    });
    expect(paid.run.requests()).toHaveLength(4);
  });

  test("the command bears an overloaded model for minutes, and longer each time", () => {
    const environment = {
      VIZZORI_MODEL_URL: "http://127.0.0.1:9",
      VIZZORI_MODEL_TOKEN: TOKEN,
    };
    const read = connectionOf({ ...NOBODY, environment }, MODELS);
    if (!read.ok) throw new Error(read.problem);
    const { attempts, firstPauseMs, paidAttempts } = read.connection;

    const pauses = Array.from(
      { length: attempts - 1 },
      (_, at) => firstPauseMs * 2 ** at,
    );
    const all = pauses.reduce((sum, pause) => sum + pause, 0);

    expect(all).toBeGreaterThan(5 * 60_000);
    // Half of a review of 15 minutes. With less than that left, it would hardly come to its end.
    expect(all).toBeLessThan(7.5 * 60_000);
    expect(paidAttempts).toBe(4);
  });

  test("a pause longer than the run has left is not waited for", async () => {
    const { run, connection } = await fakeModel([
      { kind: "error", status: 429, retryAfterSeconds: 3_600 },
    ]);
    const started = performance.now();

    expect(await ask(connection)).toMatchObject({
      kind: "failed",
      reason: "asked too often",
    });
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(run.requests()).toHaveLength(1);
  });

  test("a pause may be asked for as a date", async () => {
    const { run, connection } = await fakeModel([
      {
        kind: "raw",
        status: 503,
        headers: { "retry-after": "Fri, 01 Jan 2100 00:00:00 GMT" },
        body: "",
      },
    ]);

    expect(await ask(connection)).toMatchObject({
      kind: "failed",
      reason: "asked too often",
    });
    expect(run.requests()).toHaveLength(1);
  });

  test("ARCH-PAUSE-PASSED-ON: whoever starts agents hears of every pause the model asks for", async () => {
    const heard: Pause[] = [];
    const { connection } = await fakeModel(
      [
        { kind: "error", status: 500 },
        { kind: "error", status: 529 },
        { kind: "error", status: 429, retryAfterSeconds: 1 },
        { kind: "error", status: 429 },
      ],
      { attempts: 4, onPause: (pause) => void heard.push(pause) },
    );
    const began = Date.now();

    expect(await ask(connection)).toMatchObject({
      kind: "failed",
      reason: "asked too often",
    });

    const key = connection.address.key.name;
    // A server in trouble is no pause it asked for. The last one counts although nobody waits for it.
    expect(heard).toEqual([
      { kind: "pause", asks: "the model", key, until: expect.any(Number) },
      { kind: "pause", asks: "the model", key, until: expect.any(Number) },
    ]);
    expect(heard[0]?.until).toBeGreaterThanOrEqual(began + 1_000);
    expect(heard[1]?.until).toBeGreaterThan(heard[0]?.until ?? 0);
  });

  test("cancelling a run ends its pause", async () => {
    const { run, connection } = await fakeModel([
      { kind: "error", status: 429, retryAfterSeconds: 10 },
      say("done"),
    ]);
    const cancel = new AbortController();
    setTimeout(() => cancel.abort(), 200);
    const started = performance.now();

    expect(await ask(connection, meterOf({}, cancel.signal))).toEqual({
      kind: "stopped",
      by: "cancelled",
    });
    expect(performance.now() - started).toBeLessThan(3_000);
    expect(run.requests()).toHaveLength(1);
  });

  test("an answer that broke off is counted by what it reported", async () => {
    const { connection } = await fakeModel([
      {
        ...say("half of it"),
        tokens: { input: 1_000, output: 50 },
        breaksOff: "cut",
      },
      say("done"),
    ]);
    const meter = meterOf();

    await ask(connection, meter);

    expect(meter.attempts()[0]?.tokens.input).toBe(1_000);
    expect(meter.spent().microDollars).toBeGreaterThan(4_000);
    expect(meter.spent().costKnown).toBe(false);
  });
});

test("ARCH-RUN-LIMITS: an answer that broke off counts with the most it can cost, and people read what is known", async () => {
  const half: Step = {
    ...say("half of it"),
    tokens: { input: 1_000, output: 50 },
    breaksOff: "cut",
  };
  const { run, connection } = await fakeModel([half, half, say("done")]);
  // At most $0.024 for each of the two: 1,000 tokens in, and the 1,000 out it was allowed.
  const meter = meterOf({ microDollars: 60_000 });

  expect(await ask(connection, meter)).toEqual({
    kind: "stopped",
    by: "money",
  });
  // The third would have cost $0.02 and what it is told, and $0.012 are left.
  expect(run.requests()).toHaveLength(2);
  expect(meter.spent().microDollars).toBeLessThan(11_000);
  expect(meter.attempts()[0]?.atMostMicroDollars).toBe(24_000);
});

test("ARCH-RUN-LIMITS: nothing is asked that could cost more than is left, and an answer gets no more room than that", async () => {
  const question = { ...QUESTION, maxTokens: 32_000 };
  const { run, connection } = await fakeModel([
    { ...say("half of"), stop: "max_tokens" },
    say("done"),
  ]);
  const meter = meterOf({ microDollars: 200_000 });

  const cut = await askModel(connection, question, meter);
  const long = { ...question, system: "密".repeat(20_000) };
  const none = await askModel(connection, long, meter);

  const room = roomIn(run.requests()[0]?.body);
  expect(room).toBeGreaterThan(9_000);
  expect(room).toBeLessThan(10_000);
  expect(cut).toEqual({ kind: "stopped", by: "money" });
  expect(none).toEqual({ kind: "stopped", by: "money" });
  expect(run.requests()).toHaveLength(1);
});

describe("ARCH-RUN-LIMITS: whichever input price is the highest, a request is guessed with it", () => {
  const kinds = ["input", "cacheWrite", "cacheRead"] as const;
  const only = (kind: (typeof kinds)[number]) =>
    modelTable(
      {
        [`anthropic/${MODEL}`]: {
          ...{ input: 0, cacheWrite: 0, cacheRead: 0, output: 1_000 },
          [kind]: 4_000,
        },
      },
      {},
    );

  test.each(kinds)("before it is sent: %s", async (kind) => {
    const { run, connection } = await fakeModel([say("done")], {
      models: only(kind),
    });
    const long = { ...QUESTION, system: "密".repeat(20_000) };

    // It is told about 30,000 tokens, for $0.12, and may answer for $0.001.
    const meter = meterOf({ microDollars: 100_000 });
    expect(await askModel(connection, long, meter)).toEqual({
      kind: "stopped",
      by: "money",
    });
    expect(run.requests()).toEqual([]);
  });

  test.each(kinds)("when it broke off and said nothing: %s", async (kind) => {
    const { connection } = await fakeModel([{ kind: "nothing", then: "cut" }], {
      attempts: 1,
      models: only(kind),
    });
    const long = { ...QUESTION, system: "密".repeat(20_000) };
    const meter = meterOf();

    await askModel(connection, long, meter);

    expect(meter.attempts()[0]?.atMostMicroDollars).toBeGreaterThan(120_000);
  });
});

test("ARCH-RUN-LIMITS: one that broke off before it said anything counts, too", async () => {
  const silent: Step = { kind: "nothing", then: "cut" };
  const { connection } = await fakeModel([silent], { attempts: 1 });
  const meter = meterOf();

  await ask(connection, meter);

  expect(meter.attempts()[0]?.atMostMicroDollars).toBeGreaterThan(20_000);
});

describe("ARCH-GATEWAY-RETRIES: a refusal is not tried again", () => {
  const refusing: readonly (readonly [string, Step, string])[] = [
    ["402", { kind: "error", status: 402 }, "budget spent"],
    [
      "429 for the provider's limit of the month",
      problem(429, {
        type: "rate_limit_error",
        message: "The limit of this month is reached.",
        details: { error_code: "enforced_spend_limit_reached" },
      }),
      "budget spent",
    ],
    [
      "400 for the limit we set ourselves",
      problem(400, {
        type: "invalid_request_error",
        message:
          "You have reached your specified API usage limits. You will regain access on 2027-01-01.",
      }),
      "budget spent",
    ],
    [
      "400 for the limit we set for a workspace",
      problem(400, {
        type: "invalid_request_error",
        message:
          "You have reached your specified workspace API usage limits. You will regain access on 2027-01-01.",
      }),
      "budget spent",
    ],
    [
      "400 for prepaid money that is used up",
      problem(400, {
        type: "invalid_request_error",
        message:
          "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing.",
      }),
      "budget spent",
    ],
    [
      "422 for a spent budget in sluice",
      json(422, {
        type: "budget_exceeded",
        code: "budget_exceeded",
        message: "The budget of the key cannot cover this request.",
      }),
      "budget spent",
    ],
    ["422 for anything else", json(422, { type: "x" }), "request refused"],
    [
      "422 with nothing in it",
      { kind: "raw", status: 422, body: "" },
      "request refused",
    ],
    ["401", { kind: "error", status: 401 }, "pass closed"],
    ["403", { kind: "error", status: 403 }, "pass closed"],
    ["400", { kind: "error", status: 400 }, "request refused"],
    ["404", { kind: "error", status: 404 }, "request refused"],
    ["409", { kind: "error", status: 409 }, "request refused"],
    ["413", { kind: "error", status: 413 }, "request refused"],
  ];
  test.each(refusing)("%s", async (_name, step, reason) => {
    const { run, connection } = await fakeModel([step, say("done")]);
    const meter = meterOf();

    expect(await ask(connection, meter)).toMatchObject({
      kind: "failed",
      reason,
    });
    expect(run.requests()).toHaveLength(1);
    expect(meter.attempts()).toMatchObject([{ end: reason }]);
  });
});

describe("REVIEW-FAIL-LOUD: an answer that is not one", () => {
  const unusable: readonly (readonly [string, Step, string])[] = [
    [
      "the model refuses",
      { kind: "refusal", category: "cyber" },
      "model refused",
    ],
    [
      "the answer did not fit",
      { ...say('{"findings":['), stop: "max_tokens" },
      "answer cut",
    ],
    [
      "the conversation did not fit",
      { ...say("So"), stop: "model_context_window_exceeded" },
      "answer cut",
    ],
    [
      "the answer broke its form",
      { ...say("{}"), stop: "schema_enforcement_failed" },
      "answer unreadable",
    ],
    ["the answer is empty", say(" \n"), "answer unreadable"],
    [
      "the answer only thinks",
      { kind: "answer", parts: [{ thinking: "Hm." }] },
      "answer unreadable",
    ],
    [
      "nobody can tell what the answer cost",
      wire({ input_tokens: "many", output_tokens: 1 }),
      "answer unreadable",
    ],
  ];
  test.each(unusable)("%s", async (_name, step, reason) => {
    const { run, connection } = await fakeModel([step, say("done")]);

    expect(await ask(connection)).toMatchObject({ kind: "failed", reason });
    expect(run.requests()).toHaveLength(1);
  });

  test("the stream written by hand is readable when its numbers are", async () => {
    const { connection } = await fakeModel([
      wire({ input_tokens: 5, output_tokens: 1 }),
    ]);

    expect(await ask(connection)).toMatchObject({
      kind: "answered",
      answer: { text: "Fine." },
    });
  });
});

describe("ARCH-SINGLE-EGRESS", () => {
  test("nothing on this computer changes where a request goes or what it carries", async () => {
    const other = await fakeModel([say("from elsewhere")]);
    vi.stubEnv("ANTHROPIC_BASE_URL", other.run.url);
    vi.stubEnv("ANTHROPIC_API_KEY", "key-of-this-computer");
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "token-of-this-computer");
    vi.stubEnv("ANTHROPIC_CUSTOM_HEADERS", "x-extra: 1\nanthropic-beta: a");
    vi.stubEnv("ANTHROPIC_LOG", "debug");
    const printed = (["log", "info", "debug", "warn", "error"] as const).map(
      (level) => vi.spyOn(console, level),
    );
    const { run, connection } = await fakeModel([say("done")]);

    expect(await ask(connection)).toMatchObject({ kind: "answered" });

    expect(other.run.requests()).toEqual([]);
    const headers = Object.keys(run.requests()[0]?.headers ?? {});
    // The rest is written by Node.js itself.
    const ours = headers.filter(
      (name) =>
        !/^(host|connection|content-length|user-agent|accept-.*|sec-fetch-mode)$/.test(
          name,
        ),
    );
    expect(ours.toSorted()).toEqual([
      "accept",
      "anthropic-version",
      "content-type",
      "x-api-key",
    ]);
    for (const spy of printed) expect(spy).not.toHaveBeenCalled();
  });

  test("a redirect is not followed", async () => {
    const other = await fakeModel([say("from elsewhere")]);
    const { run, connection } = await fakeModel([
      {
        kind: "raw",
        status: 307,
        headers: { location: `${other.run.url}/v1/messages` },
        body: "",
      },
    ]);

    expect(await ask(connection)).toMatchObject({
      kind: "failed",
      reason: "request refused",
    });
    expect(run.requests()).toHaveLength(1);
    expect(other.run.requests()).toEqual([]);
  });

  test("ARCH-KEYS-SPLIT: no failure and no attempt holds the pass", async () => {
    const { connection } = await fakeModel([{ kind: "error", status: 400 }]);
    const meter = meterOf();

    const reply = await ask(connection, meter);

    expect(JSON.stringify([reply, meter.attempts()])).not.toContain(TOKEN);
  });
});

describe("ARCH-RUN-RECORD: a price is only as sure as the answer was whole", () => {
  const cases: readonly (readonly [string, Step, boolean])[] = [
    ["a whole answer", say("done"), true],
    ["a refused request is free", { kind: "error", status: 400 }, true],
    ["so is an overloaded server", { kind: "error", status: 529 }, true],
    ["silence", { kind: "nothing", then: "silence" }, false],
    ["a cut before the answer", { kind: "nothing", then: "cut" }, false],
    ["a cut in the answer", { ...say("done"), breaksOff: "cut" }, false],
    [
      "numbers that are none",
      wire({ input_tokens: "many", output_tokens: 1 }),
      false,
    ],
  ];
  test.each(cases)("%s", async (_name, step, costKnown) => {
    const { connection } = await fakeModel([step], {
      attempts: 1,
      silenceLimitMs: 300,
    });
    const meter = meterOf();

    await ask(connection, meter);

    expect(meter.attempts()).toMatchObject([{ costKnown }]);
    expect(meter.spent()).toMatchObject({ costKnown });
  });
});

test("ARCH-RUN-LIMITS: a model without a price is not asked", async () => {
  const { run, connection } = await fakeModel([say("done")]);

  const reply = await askModel(
    connection,
    { ...QUESTION, model: "claude-unheard-of" },
    meterOf(),
  );

  expect(reply).toMatchObject({ kind: "failed", reason: "no price" });
  expect(run.requests()).toEqual([]);
});

function json(status: number, body: object): Step {
  return {
    kind: "raw",
    status,
    headers: { "content-type": "application/json", "retry-after": "1" },
    body: JSON.stringify(body),
  };
}

function problem(status: number, error: object): Step {
  return json(status, { type: "error", error });
}

function roomIn(body: unknown): unknown {
  return typeof body === "object" && body !== null && "max_tokens" in body
    ? body.max_tokens
    : undefined;
}
