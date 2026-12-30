import { describe, expect, test } from "vitest";
import { startMask } from "../../src/finding/clean/keys.ts";
import { openSnapshot } from "../../src/git/snapshot.ts";
import type { AnswerForm } from "../../src/think/answer-form.ts";
import { converse, type Task } from "../../src/think/conversation.ts";
import { readOnlyTools } from "../../src/think/read-only-tools.ts";
import { defineTool, type Tool } from "../../src/think/tools/tool.ts";
import {
  fakeModel,
  meterOf,
  say,
  type FakeRun,
  type AnswerStep,
} from "../model/fake.ts";
import { modelTable } from "../../src/model/prices.ts";
import { MODEL } from "../model/names.ts";
import { EVERYTHING, GIT, makeRepository } from "./repository.ts";

const call = (
  tool: string,
  input: Readonly<Record<string, unknown>>,
): AnswerStep => ({
  kind: "answer",
  parts: [{ thinking: "Let me look." }, { tool, input }],
});

/** Takes any text for an answer, except one that says it cannot be read. */
const ANY_TEXT: AnswerForm<string> = {
  schema: { type: "object" },
  read: (text) =>
    text === "gibberish"
      ? { ok: false, problem: "it is gibberish" }
      : { ok: true, value: text },
};

function taskWith(
  tools: readonly Tool[],
  text = "Review the change.",
): Task<string> {
  return {
    model: MODEL,
    effort: "medium",
    maxTokens: 1_000,
    system: "You review code.",
    texts: [text],
    tools,
    form: ANY_TEXT,
    mask: startMask(),
  };
}

async function toolsOver(
  files: Readonly<Record<string, string>>,
): Promise<readonly Tool[]> {
  const repository = makeRepository();
  repository.write(files);
  const opened = await openSnapshot(
    { folder: repository.folder, program: GIT },
    repository.commit(),
    new AbortController().signal,
  );
  if (!opened.ok) throw new Error(opened.reason);
  return readOnlyTools(opened.snapshot, [], EVERYTHING);
}

/** What the model received, one body per request. */
function bodies({ run }: FakeRun): readonly Body[] {
  return run.requests().map(({ body }) => {
    if (!isBody(body)) throw new Error("not a body");
    return body;
  });
}

interface Block {
  readonly [field: string]: unknown;
}
interface Body {
  readonly [field: string]: unknown;
  readonly system: readonly Block[];
  readonly tools: readonly Block[];
  readonly messages: readonly {
    readonly role: string;
    readonly content: readonly Block[];
  }[];
}
const isBody = (value: unknown): value is Body =>
  typeof value === "object" && value !== null && "messages" in value;

const withoutMarks = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (name, inner: unknown) =>
      name === "cache_control" ? undefined : inner,
    ),
  );

describe("the reviewer talks to the model and reads code in between", () => {
  test("what a tool read reaches the model, and its last text comes back", async () => {
    const tools = await toolsOver({ "src/cart.ts": "total = price * 0.9;\n" });
    const fake = await fakeModel([
      call("read_file", { path: "src/cart.ts" }),
      call("search", { text: "price" }),
      say("The discount is applied twice."),
    ]);
    const meter = meterOf();

    const end = await converse(fake.connection, taskWith(tools), meter);

    expect(end).toEqual({
      kind: "answered",
      model: MODEL,
      value: "The discount is applied twice.",
    });
    expect(fake.run.stepsLeft()).toBe(0);
    expect(JSON.stringify(bodies(fake)[1]?.messages.at(-1))).toContain(
      "total = price * 0.9;",
    );
    expect(meter.spent().turns).toBe(3);
  });

  test("ARCH-SINGLE-EGRESS: a request carries the agreed fields and our four tools", async () => {
    const tools = await toolsOver({ "a.ts": "1\n" });
    const fake = await fakeModel([call("list_files", {}), say("done")]);

    await converse(fake.connection, taskWith(tools), meterOf());

    for (const body of bodies(fake)) {
      expect(Object.keys(body).toSorted()).toEqual([
        "max_tokens",
        "messages",
        "model",
        "output_config",
        "stream",
        "system",
        "thinking",
        "tools",
      ]);
      // A tool of the provider has a type. Ours have only these fields.
      expect(body.tools.map((tool) => Object.keys(tool).toSorted())).toEqual(
        Array(4).fill(["description", "input_schema", "name"]),
      );
    }
  });

  test("a conversation only grows, and thinking goes back as it came", async () => {
    const tools = await toolsOver({ "a.ts": "1\n" });
    const fake = await fakeModel([
      call("read_file", { path: "a.ts" }),
      call("list_files", {}),
      say("done"),
    ]);

    await converse(fake.connection, taskWith(tools), meterOf());

    const [first, second, third] = bodies(fake);
    for (const [earlier, later] of [
      [first, second],
      [second, third],
    ]) {
      const kept = later?.messages.slice(0, earlier?.messages.length);
      expect(withoutMarks(kept)).toEqual(withoutMarks(earlier?.messages));
      expect(later?.system).toEqual(earlier?.system);
      expect(later?.tools).toEqual(earlier?.tools);
    }
    expect(third?.messages[1]?.content[0]).toMatchObject({
      type: "thinking",
      thinking: "Let me look.",
      signature: expect.stringMatching(/^signature_/),
    });
  });

  test("what was sent before is read from the cache: the task and the newest message are marked", async () => {
    const tools = await toolsOver({ "a.ts": "1\n" });
    const fake = await fakeModel([call("list_files", {}), say("done")]);

    await converse(fake.connection, taskWith(tools), meterOf());

    for (const body of bodies(fake)) {
      expect(body.system.at(-1)).toHaveProperty("cache_control");
      expect(body.messages.at(-1)?.content.at(-1)).toHaveProperty(
        "cache_control",
      );
      expect(JSON.stringify(body).split('"cache_control"')).toHaveLength(3);
    }
  });

  test("several calls in one answer come back together, in their order", async () => {
    const words = ["one", "two", "three", "four", "five", "six"];
    const tools = await toolsOver(
      Object.fromEntries(words.map((word) => [word, `the ${word} file\n`])),
    );
    const fake = await fakeModel([
      {
        kind: "answer",
        parts: words.map((path) => ({ tool: "read_file", input: { path } })),
      },
      say("done"),
    ]);

    await converse(fake.connection, taskWith(tools), meterOf());

    const results = bodies(fake)[1]?.messages.at(-1)?.content ?? [];
    expect(
      results.map((block) => /the (\w+) file/.exec(JSON.stringify(block))?.[1]),
    ).toEqual(words);
  });

  test("a call that is wrong is explained to the model, and the review goes on", async () => {
    const tools = await toolsOver({ "a.ts": "1\n" });
    const fake = await fakeModel([
      call("run_tests", {}),
      call("read_file", { file: "a.ts" }),
      say("done"),
    ]);

    const end = await converse(fake.connection, taskWith(tools), meterOf());

    expect(end.kind).toBe("answered");
    for (const body of bodies(fake).slice(1)) {
      expect(body.messages.at(-1)?.content[0]).toMatchObject({
        type: "tool_result",
        is_error: true,
      });
    }
  });

  test("half of an emoji does not spoil the request", async () => {
    const tools = await toolsOver({ "a.ts": `${"a".repeat(1_999)}😀 end\n` });
    const fake = await fakeModel([
      call("read_file", { path: "a.ts" }),
      say("done"),
    ]);

    await converse(fake.connection, taskWith(tools, "Cut: \ud83d"), meterOf());

    const texts = JSON.stringify(bodies(fake)[1]);
    expect(texts).not.toMatch(/\\ud[89a-f]/i);
    expect(texts).toContain("more characters");
  });

  test("a tool that breaks ends the review and is not shown to the model as an answer", async () => {
    const fake = await fakeModel([call("broken", {}), say("no findings")]);
    const broken = toolThat("broken", () => {
      throw new Error("the disk is gone");
    });

    await expect(
      converse(fake.connection, taskWith([broken]), meterOf()),
    ).rejects.toThrow("the disk is gone");
    expect(fake.run.requests()).toHaveLength(1);
  });
});

describe("REVIEW-FAIL-LOUD: an answer that cannot be read", () => {
  test("is asked for again, and leaves nothing in the conversation", async () => {
    const tools = await toolsOver({ "a.ts": "1\n" });
    const fake = await fakeModel([
      call("list_files", {}),
      say("gibberish"),
      { ...say("{}"), stop: "schema_enforcement_failed" },
      say("done"),
    ]);

    const end = await converse(fake.connection, taskWith(tools), meterOf());

    expect(end).toMatchObject({ kind: "answered", value: "done" });
    const [, second, third, fourth] = bodies(fake);
    expect(third).toEqual(second);
    expect(fourth).toEqual(second);
  });

  test("is a failure once it was asked for as often as we may", async () => {
    const fake = await fakeModel([
      say("gibberish"),
      say("gibberish"),
      say("gibberish"),
      say("done"),
    ]);

    const end = await converse(fake.connection, taskWith([]), meterOf());

    expect(end).toEqual({
      kind: "failed",
      reason: "answer unreadable",
      detail: "it is gibberish",
    });
    expect(fake.run.requests()).toHaveLength(3);
  });

  test("costs money, so it is not asked for as often as a server that turns us away", async () => {
    const gibberish = say("gibberish");
    const fake = await fakeModel([gibberish, gibberish, gibberish], {
      attempts: 9,
      paidAttempts: 2,
    });

    const end = await converse(fake.connection, taskWith([]), meterOf());

    expect(end).toMatchObject({ kind: "failed", reason: "answer unreadable" });
    expect(fake.run.requests()).toHaveLength(2);
  });

  test("costs money like any other, so the limit holds here, too", async () => {
    const tokens = { input: 1_000, output: 10 };
    const fake = await fakeModel([
      { ...say("gibberish"), tokens },
      say("done"),
    ]);

    const end = await converse(
      fake.connection,
      taskWith([]),
      // An answer may cost $0.02, so after the first there is not enough for another one.
      meterOf({ microDollars: 24_000 }),
    );

    expect(end).toEqual({ kind: "stopped", by: "money" });
    expect(fake.run.requests()).toHaveLength(1);
  });
});

describe("ARCH-RUN-LIMITS, REVIEW-LIMITS: a run stops at its limits", () => {
  const again = call("list_files", {});

  test("turns", async () => {
    const tools = await toolsOver({ "a.ts": "1\n" });
    const fake = await fakeModel([again, again, again]);

    const end = await converse(
      fake.connection,
      taskWith(tools),
      meterOf({ turns: 2 }),
    );

    expect(end).toEqual({ kind: "stopped", by: "turns" });
    expect(fake.run.requests()).toHaveLength(2);
  });

  test("money, guessed with the highest input price before what was read is shown", async () => {
    const prices = { input: 4_000, cacheWrite: 0, cacheRead: 0, output: 0 };
    const { connection } = await fakeModel([call("look", {}), say("done")], {
      models: modelTable({ [`anthropic/${MODEL}`]: prices }, {}),
    });
    const look = defineTool(
      { name: "look", description: "For a test.", fields: {} },
      () => Promise.resolve({ ok: true, text: "密".repeat(20_000) }),
    );
    const guessed: number[] = [];
    const allows = (microDollars: number): boolean => {
      guessed.push(microDollars);
      return true;
    };
    const reading = { allows, refusal: { ok: false, text: "No." } } as const;

    await converse(connection, { ...taskWith([look]), reading }, meterOf());

    // 30,000 tokens at $4 a million, and once more when nothing keeps them.
    expect(Math.max(...guessed)).toBeGreaterThan(240_000);
  });

  test("money, with the cache counted, and the next agent of the run gets nothing", async () => {
    const tools = await toolsOver({ "a.ts": "1\n" });
    const tokens = { input: 100, output: 10, cacheRead: 5_000, cacheWrite: 80 };
    const fake = await fakeModel([{ ...again, tokens }, again, again]);
    // 100 × 4 + 10 × 20 + 5,000 × 0.2 + 80 × 5, and the next answer may cost 1,000 × 20 besides what it is told.
    const meter = meterOf({ microDollars: 24_500 });

    const end = await converse(fake.connection, taskWith(tools), meter);
    const next = await converse(fake.connection, taskWith(tools), meter);

    expect(meter.spent().microDollars).toBe(2_000);
    expect(end).toEqual({ kind: "stopped", by: "money" });
    expect(next).toEqual({ kind: "stopped", by: "money" });
    expect(fake.run.requests()).toHaveLength(1);
  });

  test("time, also in the middle of an answer", async () => {
    const tools = await toolsOver({ "a.ts": "1\n" });
    const fake = await fakeModel([{ kind: "nothing", then: "silence" }]);
    const started = performance.now();

    const end = await converse(
      fake.connection,
      taskWith(tools),
      meterOf({ timeMs: 200 }),
    );

    expect(end).toEqual({ kind: "stopped", by: "time" });
    expect(performance.now() - started).toBeLessThan(3_000);
    expect(fake.run.requests()).toHaveLength(1);
  });

  test("time, while a tool works", async () => {
    const fake = await fakeModel([call("slow", {}), say("done")]);

    const end = await converse(
      fake.connection,
      taskWith([slowTool()]),
      meterOf({ timeMs: 300 }),
    );

    expect(end).toEqual({ kind: "stopped", by: "time" });
    expect(fake.run.requests()).toHaveLength(1);
  });

  test("a limit nobody can compare with lets nothing through", async () => {
    const fake = await fakeModel([say("done")]);

    const end = await converse(
      fake.connection,
      taskWith([]),
      meterOf({ microDollars: Number.NaN }),
    );

    expect(end).toEqual({ kind: "stopped", by: "money" });
    expect(fake.run.requests()).toEqual([]);
  });
});

describe("ARCH-PROJECT-ISOLATION: reviews never mix", () => {
  test("five reviews at once, each with a word no other has", async () => {
    const words = ["apple", "birch", "cedar", "daisy", "elder"];

    const reviews = await Promise.all(
      words.map(async (word) => {
        const tools = await toolsOver({ "a.ts": `${word}\n` });
        const fake = await fakeModel([
          call("read_file", { path: "a.ts" }),
          say(word),
        ]);
        const task = taskWith(tools, `Review ${word}.`);
        const end = await converse(fake.connection, task, meterOf());
        return { word, end, sent: JSON.stringify(bodies(fake)) };
      }),
    );

    for (const { word, end, sent } of reviews) {
      expect(end).toMatchObject({ kind: "answered", value: word });
      expect(words.filter((other) => sent.includes(other))).toEqual([word]);
    }
  });

  test("cancelling one stops it at once and leaves the other alone", async () => {
    const cancel = new AbortController();
    const silent = await fakeModel([{ kind: "nothing", then: "silence" }]);
    const other = await fakeModel([{ ...say("done"), delayMs: 300 }]);

    const both = Promise.all([
      converse(silent.connection, taskWith([]), meterOf({}, cancel.signal)),
      converse(other.connection, taskWith([]), meterOf()),
    ]);
    setTimeout(() => cancel.abort(), 100);
    const started = performance.now();

    expect(await both).toMatchObject([
      { kind: "stopped", by: "cancelled" },
      { kind: "answered", value: "done" },
    ]);
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});

function toolThat(name: string, run: Parameters<typeof defineTool>[1]): Tool {
  return defineTool({ name, description: "For a test.", fields: {} }, run);
}

function slowTool(): Tool {
  return toolThat(
    "slow",
    (_input, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      }),
  );
}
