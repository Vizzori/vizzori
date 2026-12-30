import { expect, test } from "vitest";
import { REVIEW } from "../../src/decider/review/flow.ts";
import type { Flow } from "../../src/flow/flow.ts";
import { describe } from "../../src/flow/show/description.ts";

const stepIn = (flow: Flow, id: string) => {
  const step = describe(flow).steps.find((one) => one.id === id);
  if (step === undefined) throw new Error(`no step ${id}`);
  return step;
};

test("CORE-TRY: the description names every step of the review in its order, and whose results it gets", () => {
  const { flow, version, steps } = describe(REVIEW);
  expect({ flow, version }).toEqual({ flow: "review", version: 1 });
  expect(steps.map(({ id, by, gets }) => [id, by, ...gets])).toEqual([
    ["collect", "tool"],
    ["look", "agent", "collect"],
    ["sort", "tool", "look"],
    ["verify", "agent", "sort"],
    ["select", "tool", "verify"],
    ["message", "publish", "select"],
  ]);
});

test("CORE-TRY: every answer of a step is there, those nobody wrote a rule for among them", () => {
  expect(stepIn(REVIEW, "verify").answers).toEqual([
    { when: "confirmed", goes: [{ step: "select" }], from: "code" },
    { when: "refuted", goes: [{ step: "select" }], from: "code" },
    {
      when: "broke",
      goes: [{ do: "repeat" }, { end: "fail" }],
      from: "default",
    },
    { when: "pause", goes: [{ end: "fail" }], from: "default" },
    { when: "refused", goes: [{ end: "fail" }], from: "default" },
    { when: "limit", goes: [{ end: "go-on" }], from: "default" },
    { when: "unreadable", goes: [{ end: "fail" }], from: "default" },
    { when: "missing", goes: [{ end: "go-on" }], from: "default" },
    { when: "unsure", goes: [{ end: "record" }], from: "default" },
  ]);
});

test("CORE-TRY: a rule about one kind stands beside the one for all others", () => {
  const steps = REVIEW.steps.map((step) =>
    step.id === "verify"
      ? {
          ...step,
          rules: [
            {
              when: "unsure",
              about: ["security"],
              do: ["repeat", "record"],
            } as const,
          ],
        }
      : step,
  );
  const { answers } = stepIn({ ...REVIEW, steps }, "verify");
  expect(answers.filter(({ when }) => when === "unsure")).toEqual([
    {
      when: "unsure",
      about: ["security"],
      goes: [{ do: "repeat" }, { end: "record" }],
      from: "flow",
    },
    { when: "unsure", goes: [{ end: "record" }], from: "default" },
  ]);
});
