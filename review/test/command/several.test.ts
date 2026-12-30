import { expect, test } from "vitest";
import { pullRequestDesk } from "../host/pull-request-desk.ts";
import {
  branchOf,
  deskWith,
  DIVISION,
  findings,
  recordNamedIn,
  verdict,
  type Files,
} from "./command.ts";

const PATH = "src/price.ts";

/** A repository with two entries for the same definition, each on a model of its own. */
const withTwo = (more = "") => {
  const settings: Files = {
    ".vizzori/review.yaml": `reviewers:
  bugs: {}
  second: { uses: bugs, model: anthropic/claude-opus-5-6 }
${more}`,
  };
  return branchOf(
    {
      ...settings,
      [PATH]: "export const share = (total, count) =>\n  total;\n",
    },
    { [PATH]: "export const share = (total, count) =>\n  total / count;\n" },
  );
};

const modelsOf = (desk: Awaited<ReturnType<typeof deskWith>>) =>
  desk.run.requests().map(({ body }) => body);

test("RULES-REVIEWERS: one definition works twice under two names, each on its model and with its record", async () => {
  const desk = await deskWith(
    [findings(DIVISION), verdict("confirmed"), findings()],
    withTwo(),
  );

  const { code, out } = await desk.review();

  expect(code).toBe(0);
  expect(modelsOf(desk)).toMatchObject([
    { model: "claude-opus-5-5" },
    { model: "claude-opus-5-5" },
    { model: "claude-opus-5-6" },
  ]);
  const [first = "", second = ""] = out.split("Reviewer second\n");
  expect(first).toMatch(/^Reviewer bugs\n/);
  expect(first).toContain("1 finding");
  expect(second).toContain("No findings");
  expect(new Set(out.match(/^Record: .+$/gm)).size).toBe(2);
});

test("RULES-REVIEWERS: each reviewer gets the answers meant for it, whoever asks first", async () => {
  const opus = (version: string) => `"model":"claude-opus-${version}"`;
  const reviewer = '"findings"';
  const verifier = '"verdict"';
  const desk = await deskWith(
    [
      { when: [opus("5-6"), reviewer], steps: [findings()] },
      { when: [opus("5-5"), reviewer], steps: [findings(DIVISION)] },
      { when: [opus("5-5"), verifier], steps: [verdict("confirmed")] },
    ],
    withTwo(),
  );

  const both = await Promise.all([
    desk.review("--reviewer", "second"),
    desk.review("--reviewer", "bugs"),
  ]);

  expect(both.map(({ out }) => out.split(",")[0])).toEqual([
    "No findings",
    "1 finding",
  ]);
  expect(desk.run.stepsLeft()).toBe(0);
});

test("RULES-REVIEWERS: two verifiers on one model get each the answers for its own finding", async () => {
  const opus = (version: string) => `"model":"claude-opus-${version}"`;
  const problem = "The count can be missing.";
  const desk = await deskWith(
    [
      {
        when: [opus("5-6"), '"findings"'],
        steps: [findings({ ...DIVISION, problem })],
      },
      { when: [opus("5-5"), '"findings"'], steps: [findings(DIVISION)] },
      { when: ['"verdict"', problem], steps: [verdict("refuted")] },
      {
        when: ['"verdict"', DIVISION.problem],
        steps: [verdict("confirmed")],
      },
    ],
    withTwo(),
  );

  const [second, bugs] = await Promise.all([
    desk.review("--reviewer", "second"),
    desk.review("--reviewer", "bugs"),
  ]);

  const verified = (answeredBy: string, kind: string) => ({
    outcome: { kind: "done", answeredBy },
    findings: [{ verification: { kind, answeredBy: "claude-opus-5-5" } }],
  });
  expect(recordNamedIn(second).record).toMatchObject(
    verified("claude-opus-5-6", "refuted"),
  );
  expect(recordNamedIn(bugs).record).toMatchObject(
    verified("claude-opus-5-5", "confirmed"),
  );
  expect(desk.run.stepsLeft()).toBe(0);
});

test("RULES-REVIEWERS: a person can start one of them", async () => {
  const desk = await deskWith([findings()], withTwo());

  const { code, out } = await desk.review("--reviewer", "second");

  expect(code).toBe(0);
  expect(modelsOf(desk)).toMatchObject([{ model: "claude-opus-5-6" }]);
  expect(out).not.toContain("Reviewer");
});

test("RULES-REVIEWERS: a name that is no reviewer costs nothing, and the answer names those there are", async () => {
  const desk = await deskWith([], withTwo());

  const { code, err } = await desk.review("--reviewer", "third");

  expect(code).toBe(2);
  expect(err).toContain("--reviewer needs one of these: bugs, second");
});

test("RULES-REVIEWERS: more than four reviewers that are on are refused", async () => {
  const more = [3, 4, 5].map((at) => `  r${at}: { uses: bugs }\n`).join("");
  const desk = await deskWith([], withTwo(more));

  const { code, err } = await desk.review();

  expect(code).toBe(1);
  expect(err).toContain("5 reviewers are on, and at most 4 may be");
});

test("RULES-REVIEWERS: a pull request says which reviewers are on when nobody chose one, and names the one that worked", async () => {
  const none = await pullRequestDesk("GitHub", [], withTwo());
  expect((await none.review()).code).toBe(1);
  expect(none.messages()[0]).toContain("2 are on: bugs, second");

  const one = await pullRequestDesk(
    "GitHub",
    [findings(DIVISION), verdict("confirmed")],
    withTwo(),
  );
  expect((await one.review("--reviewer", "second")).code).toBe(0);
  expect(one.messages()[0]).toContain("reviewer `second`");
  expect(one.run.requests()[0]?.body).toMatchObject({
    model: "claude-opus-5-6",
  });
});
