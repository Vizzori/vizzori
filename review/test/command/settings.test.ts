import { describe, expect, test } from "vitest";
import { HOSTS } from "../host/dialects.ts";
import {
  pullRequestDesk,
  type PullRequestDesk,
} from "../host/pull-request-desk.ts";
import {
  branchOf,
  DIVISION,
  findings,
  recordNamedIn,
  verdict,
  type Files,
} from "./command.ts";
import { unbroken } from "./message.ts";

const SETTINGS = ".vizzori/review.yaml";
const found = [findings(DIVISION), verdict("confirmed")];

const before = {
  "src/price.ts": "export const share = (total, count) =>\n  total;\n",
};
const after = {
  "src/price.ts": "export const share = (total, count) =>\n  total / count;\n",
};

/** The main branch has these files as well, and the change adds those. */
const divides = (main: Files, change: Files = {}) =>
  branchOf({ ...before, ...main }, { ...after, ...change });

const bugs = (fields: string): Files => ({
  [SETTINGS]: `reviewers:\n  bugs:\n    ${fields}\n`,
});

/** Another commit on the main branch, after the branch of the change left it. */
function onMain({ repository }: PullRequestDesk, files: Files): string {
  repository.git("switch", "--quiet", "main");
  repository.write(files);
  return repository.commit();
}

/** Not one request was paid for, and the one message says why. */
function onlySaid(desk: PullRequestDesk): string {
  expect(desk.run.requests()).toEqual([]);
  const [message = "", ...others] = desk.messages();
  expect(others).toEqual([]);
  return message;
}

describe.each(HOSTS)("the settings of a pull request on %s", (name) => {
  test("RULES-REGISTERED-ONLY: settings that only the pull request has are not used", async () => {
    const desk = await pullRequestDesk(
      name,
      found,
      divides({}, bugs("{ model: anthropic/claude-opus-5-6, mode: off }")),
    );

    const ended = await desk.review();

    expect(ended.code).toBe(0);
    expect(desk.run.requests().map(({ body }) => body)).toMatchObject([
      { model: "claude-opus-5-5" },
      { model: "claude-opus-5-5" },
    ]);
    expect(desk.messages()[0]).toContain("settings of the release");
  });

  test("RULES-REVIEWERS: the main branch sets the model, the paths, a limit and the number of findings", async () => {
    const desk = await pullRequestDesk(
      name,
      [
        findings(DIVISION, { ...DIVISION, kind: "security" }),
        verdict("confirmed"),
        verdict("confirmed"),
      ],
      divides(
        bugs(
          '{ model: anthropic/claude-opus-5-6, paths: ["src/**"], limits: { usdPerRun: 1 }, maxFindings: 1 }',
        ),
        { "docs/price.md": "A share.\n" },
      ),
    );
    const main = desk.repository.git("rev-parse", "main");

    const ended = await desk.review();

    expect(ended.code).toBe(0);
    expect(desk.run.requests()[0]?.body).toMatchObject({
      model: "claude-opus-5-6",
    });
    const [message] = desk.messages();
    expect(message).toContain(`settings of commit \`${main}\``);
    expect(message).toContain("**vizzori: 1 finding.**");
    expect(message).toContain("Read 1 of 1 changed file at");
    expect(message).toContain("1 more was left out");
    expect(message).toContain("Left out by the settings: docs/price.md");
    const file = { from: "settings file" };
    expect(recordNamedIn(ended).record).toMatchObject({
      format: 4,
      settings: {
        model: "claude-opus-5-6",
        maxFindings: 1,
        limits: { microDollars: 1_000_000, turns: 40 },
      },
      sources: {
        file: main,
        model: file,
        maxFindings: file,
        limits: { microDollars: file, turns: { from: "release" } },
      },
    });
  });

  test("RULES-REVIEWERS: the reviewer is off, and the message says so", async () => {
    const desk = await pullRequestDesk(name, [], divides(bugs("mode: off")));

    const ended = await desk.review();

    // The team wanted it this way, so nothing went wrong.
    expect(ended.code).toBe(0);
    const message = onlySaid(desk);
    expect(message).toContain(`\`bugs\` is off in \`${SETTINGS}\`.`);
    expect(message).toContain("Nothing was reviewed.");
    expect(message).not.toContain("no findings");
    expect(recordNamedIn(ended).record).toMatchObject({
      outcome: { kind: "off" },
      microDollars: 0,
    });
  });

  test("RULES-REVIEWERS: a mistyped setting stops the review, and the message names its line", async () => {
    const desk = await pullRequestDesk(
      name,
      [],
      divides(bugs("mode: on\n    maxFinding: 3")),
    );
    const main = desk.repository.git("rev-parse", "main");

    const { code, err } = await desk.review();

    expect(code).toBe(1);
    const message = onlySaid(desk);
    expect(message).toContain("the review did not happen.");
    for (const words of [
      `${SETTINGS}, line 4: there is no field reviewers.bugs.maxFinding`,
    ]) {
      expect(unbroken(message)).toContain(words);
      expect(err).toContain(words);
    }
    expect(message).toContain(`settings of commit \`${main}\``);
    expect(err).toMatch(/^Message: /m);
  });

  test("ARCH-SETTINGS-AT-BASE: a base that is not on the main branch has no say", async () => {
    const desk = await pullRequestDesk(name, [], divides({}));
    const { repository, host } = desk;
    repository.git("switch", "--quiet", "--create", "side", "main");
    repository.write(bugs("mode: off"));
    repository.commit();
    host.state.baseBranch = "side";

    const { code } = await desk.review();

    expect(code).toBe(1);
    const message = onlySaid(desk);
    expect(message).toContain("the review did not happen.");
    expect(message).toContain("it does not go to the main branch");
    expect(message).not.toContain("is off");
    expect(message).not.toContain("settings of");
  });

  test("RULES-REGISTERED-ONLY: nobody gets old settings by starting from an old commit", async () => {
    const desk = await pullRequestDesk(
      name,
      [...found, ...found],
      divides(bugs("mode: off")),
    );
    const { repository, host } = desk;
    repository.git("branch", "old", "main");
    const main = onMain(desk, bugs("mode: on"));

    // The branch of the change left main while the reviewer was off.
    expect((await desk.review()).code).toBe(0);
    expect(desk.messages()[0]).toContain(`settings of commit \`${main}\``);
    expect(desk.messages()[0]).toContain("1 finding");

    // And here even the branch it goes to is that old.
    host.state.baseBranch = "old";
    expect((await desk.review()).code).toBe(0);
    expect(desk.messages()[0]).toContain(`settings of commit \`${main}\``);
    expect(desk.run.requests()).toHaveLength(4);
  });

  test("the main branch need not be called main", async () => {
    const desk = await pullRequestDesk(name, [], divides(bugs("mode: off")));
    desk.repository.git("branch", "--move", "main", "trunk");
    Object.assign(desk.host.state, {
      baseBranch: "trunk",
      mainBranch: "trunk",
    });

    expect((await desk.review()).code).toBe(0);
    expect(onlySaid(desk)).toContain("`bugs` is off");
  });
});
