import { expect, test } from "vitest";
import { askModel } from "../../src/model/ask.ts";
import type { Question } from "../../src/model/question.ts";
import { fakeModel, meterOf, say } from "./fake.ts";
import { MODEL } from "./names.ts";
import type { Script } from "./stub.ts";

const question = (system: string): Question => ({
  model: MODEL,
  effort: "medium",
  maxTokens: 1_000,
  system,
  tools: [],
  answerSchema: { type: "object" },
  messages: [{ kind: "task", texts: ["Review the change."] }],
});

/** What each of these agents hears, when all ask at the same time. */
async function heard(
  script: Script,
  ...agents: readonly string[]
): Promise<readonly string[]> {
  const { connection } = await fakeModel(script);
  const replies = await Promise.all(
    agents.map((agent) => askModel(connection, question(agent), meterOf())),
  );
  return replies.map((reply) =>
    reply.kind === "answered" ? reply.answer.text : reply.kind,
  );
}

const LANES: Script = [
  {
    when: ["You look for bugs."],
    steps: [{ ...say("bug 1"), delayMs: 100 }, say("bug 2")],
  },
  { when: ["You look at names."], steps: [say("name 1")] },
];

test("agents that ask at the same time get their own answers", async () => {
  expect(
    await heard(LANES, "You look for bugs.", "You look at names."),
  ).toEqual(["bug 1", "name 1"]);
  expect(
    await heard(LANES, "You look at names.", "You look for bugs."),
  ).toEqual(["name 1", "bug 1"]);
});

test("a request that fits no agent, or two, is refused, and so is one too many", async () => {
  expect(await heard(LANES, "You look at tests.")).toEqual(["failed"]);
  expect(await heard(LANES, "You look for bugs. You look at names.")).toEqual([
    "failed",
  ]);
  const names = "You look at names.";
  expect((await heard(LANES, names, names)).toSorted()).toEqual([
    "failed",
    "name 1",
  ]);
});
