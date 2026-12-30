import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { HOSTS } from "../host/dialects.ts";
import {
  pullRequestDesk,
  type PullRequestDesk,
} from "../host/pull-request-desk.ts";
import {
  branchOf,
  deskWith,
  DIVISION,
  emptyFolder,
  findings,
  recordNamedIn,
  start,
  verdict,
  type Files,
} from "./command.ts";
import { listedIn, unbroken } from "./message.ts";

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

const SECOND = ["--reviewer", "second"];
const BUGS = ["--reviewer", "bugs"];
const YES = verdict("confirmed");

test.each(HOSTS)(
  "RULES-REVIEWERS: what one reviewer found stays in full when another one finds nothing, on %s",
  async (name) => {
    const desk = await pullRequestDesk(
      name,
      [findings(DIVISION), YES, findings(), findings()],
      withTwo(),
    );
    expect((await desk.review(...BUGS)).code).toBe(0);

    expect((await desk.review(...SECOND)).code).toBe(0);

    const message = desk.message();
    expect(message).toContain("reviewer `second`");
    expect(listedIn(message).map(({ box }) => box)).toEqual([
      expect.stringContaining(DIVISION.problem),
    ]);
    expect(message).not.toMatch(/not found again/i);
    expect(message).toContain("found by another reviewer");

    // It is for the one that found it to say that it does not find it again.
    expect((await desk.review(...BUGS)).code).toBe(0);
    expect(desk.message()).toContain("Not found again: 1");
    expect(listedIn(desk.message())).toEqual([]);
  },
);

test("RULES-REVIEWERS: a finding of two reviewers stays until neither of them finds it", async () => {
  const desk = await pullRequestDesk(
    "GitHub",
    [findings(DIVISION), YES, findings(DIVISION), YES, findings(), findings()],
    withTwo(),
  );
  await desk.review(...BUGS);
  await desk.review(...SECOND);
  expect(desk.message()).toContain(", found again");

  await desk.review(...BUGS);
  expect(listedIn(desk.message())).toHaveLength(1);

  await desk.review(...SECOND);
  expect(desk.message()).toContain("Not found again: 1");
});

/** Somebody takes the second reviewer out of the settings of the main branch. */
const BUGS_OFF =
  "The reviewer `bugs` is off. 1 finding that only it had found left this list.";

function removeSecond({ repository }: PullRequestDesk): void {
  repository.write({ ".vizzori/review.yaml": "reviewers:\n  bugs: {}\n" });
  repository.commit();
}

test("RULES-REVIEWERS: what only a reviewer of the release found leaves the message when the repository turns it off, and is new when it is on again", async () => {
  const desk = await pullRequestDesk("GitLab", [
    ...[findings(DIVISION), YES],
    ...[findings(DIVISION), YES],
  ]);
  const turn = (mode: string): void => {
    desk.repository.write({
      ".vizzori/review.yaml": `reviewers:\n  bugs: { mode: ${mode} }\n`,
    });
    desk.repository.commit();
  };
  await desk.review();
  expect(listedIn(desk.message())).toHaveLength(1);
  turn("off");

  const { code, err } = await desk.review();

  expect(code).toBe(0);
  expect(unbroken(desk.message())).toContain(BUGS_OFF);
  expect(err).toContain(BUGS_OFF);
  expect(listedIn(desk.message())).toEqual([]);

  await desk.review();
  expect(desk.message()).not.toContain("left this list");

  turn("on");
  await desk.review();
  // Nothing in the message says that anybody heard of it before.
  expect(desk.message()).toContain("**vizzori: 1 finding.**");
  expect(desk.message()).not.toContain("first shown");
  expect(listedIn(desk.message())).toHaveLength(1);
});

test("RULES-REVIEWERS: what only a reviewer found that the service turned off leaves the message, and what others found stays", async () => {
  const other = { ...DIVISION, kind: "error-handling", problem: "Too bad." };
  const desk = await pullRequestDesk(
    "GitHub",
    [
      ...[findings(DIVISION), YES],
      ...[findings(other), YES],
      ...[findings(other), YES],
    ],
    withTwo(),
  );
  await desk.review(...BUGS);
  await desk.review(...SECOND);
  expect(listedIn(desk.message())).toHaveLength(2);
  const file = join(emptyFolder(), "service.yaml");
  writeFileSync(
    file,
    `reviewers:
  bugs: { mode: off }
  second: { uses: bugs, model: anthropic/claude-opus-5-6 }
`,
  );

  await start(["review", "--pull-request", desk.host.link], {
    folder: desk.folder,
    environment: { ...desk.environment, VIZZORI_SERVICE_SETTINGS: file },
  }).ended;

  expect(unbroken(desk.message())).toContain(BUGS_OFF);
  expect(listedIn(desk.message()).map(({ box }) => box)).toEqual([
    expect.stringContaining(other.problem),
  ]);
});

test.each(HOSTS)(
  "RULES-REVIEWERS: what only a reviewer found that is not in the settings any more leaves the message, which says so, on %s",
  async (name) => {
    const other = { ...DIVISION, kind: "error-handling", problem: "Too bad." };
    const desk = await pullRequestDesk(
      name,
      [
        ...[findings(DIVISION), YES],
        ...[findings(other), YES],
        ...[findings(DIVISION), YES],
        ...[findings(DIVISION), YES],
      ],
      withTwo(),
    );
    await desk.review(...BUGS);
    await desk.review(...SECOND);
    // As long as it is in the settings, it is only not its turn.
    await desk.review(...BUGS);
    expect(listedIn(desk.message())).toHaveLength(2);
    removeSecond(desk);

    const { code, err } = await desk.review();

    expect(code).toBe(0);
    const said =
      "The reviewer `second` is not in the settings any more. 1 finding that only it had found left this list.";
    expect(unbroken(desk.message())).toContain(said);
    expect(err).toContain(said);
    expect(listedIn(desk.message()).map(({ box }) => box)).toEqual([
      expect.stringContaining(DIVISION.problem),
    ]);
    expect(desk.message()).not.toContain("found by another reviewer");
  },
);

test("RULES-REVIEWERS: what a reviewer that is gone found together with another one stays, and that one alone decides about it", async () => {
  const desk = await pullRequestDesk(
    "GitHub",
    [findings(DIVISION), YES, findings(DIVISION), YES, findings()],
    withTwo(),
  );
  await desk.review(...BUGS);
  await desk.review(...SECOND);
  removeSecond(desk);

  await desk.review();

  expect(desk.message()).toContain("Not found again: 1");
  expect(desk.message()).not.toContain("not in the settings any more");
});

test("RULES-REVIEWERS: a label that skips the review keeps no finding of a reviewer that is gone", async () => {
  const desk = await pullRequestDesk(
    "GitHub",
    [findings(DIVISION), YES],
    withTwo(),
  );
  await desk.review(...SECOND);
  removeSecond(desk);
  desk.host.state.labels = ["vizzori-skip"];

  await desk.review();

  expect(desk.message()).toContain("not in the settings any more");
  expect(listedIn(desk.message())).toEqual([]);
});

test("RULES-REVIEWERS: of two reviewers at once, the one that ends last keeps the finding of the other, whichever began first", async () => {
  const desk = await pullRequestDesk(
    "GitHub",
    [findings(DIVISION), YES, findings(), findings()],
    withTwo(),
  );
  const step = (...args: string[]) =>
    start(["review", ...args, "--pull-request", desk.host.link], {
      folder: desk.folder,
      environment: desk.environment,
    }).ended;
  const reviewed = async (who: readonly string[]): Promise<string> =>
    recordNamedIn(await step("--no-message", ...who)).file;
  const bugs = await reviewed(BUGS);
  const second = await reviewed(SECOND);
  expect((await step("publish", "--record", second)).code).toBe(0);

  expect((await step("publish", "--record", bugs)).code).toBe(0);

  expect(desk.message()).toContain("**vizzori: 1 finding.**");
  expect(listedIn(desk.message())).toHaveLength(1);

  // But an older result of the same reviewer is still an old one.
  await desk.review(...BUGS);
  const again = await step("publish", "--record", bugs);
  expect(again.code).toBe(1);
  expect(again.err).toContain("a review that began later");
  expect(desk.message()).toContain("Not found again: 1");
});
