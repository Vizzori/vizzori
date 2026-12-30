import { describe, expect, test } from "vitest";
import type { StubStep } from "../model/stub.ts";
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
    expect(message).toContain("Read 1 of 2 changed files at");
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

  test("RULES-REVIEWERS: with a mistyped setting the last good ones count, and the message names its line", async () => {
    const desk = await pullRequestDesk(
      name,
      found,
      divides(bugs("model: anthropic/claude-opus-5-6")),
    );
    const good = desk.repository.git("rev-parse", "main");
    onMain(desk, { "README.md": "Another shop.\n" });
    onMain(desk, bugs("mode: off\n    maxFinding: 3"));
    const bad = onMain(desk, bugs("mode: off\n    maxFindings: many"));

    const { code, err } = await desk.review();

    expect(code).toBe(0);
    expect(desk.run.requests()[0]?.body).toMatchObject({
      model: "claude-opus-5-6",
    });
    const message = desk.message();
    expect(message).toContain("**vizzori: 1 finding.**");
    expect(message).toContain(
      `**The settings cannot be read,** so those of commit \`${good.slice(0, 12)}\` count`,
    );
    expect(message).toContain(`settings of commit \`${good}\``);
    for (const text of [unbroken(message), err])
      expect(text).toContain(
        `${SETTINGS}, line 4: reviewers.bugs.maxFindings must be`,
      );
    expect(message).toContain(`at commit ${bad.slice(0, 12)} `);
  });

  test("RULES-REVIEWERS: when there never were readable settings, those of the release count", async () => {
    const desk = await pullRequestDesk(
      name,
      found,
      divides(bugs("mode: good")),
    );

    expect((await desk.review()).code).toBe(0);

    expect(desk.message()).toContain("**vizzori: 1 finding.**");
    expect(desk.message()).toContain(
      "**The settings cannot be read,** so those of the release count.",
    );
    expect(desk.message()).toContain("settings of the release");
  });

  test("RULES-REVIEWERS: a refused file opens nothing, and closes what it names", async () => {
    const desk = await pullRequestDesk(
      name,
      [findings()],
      divides(
        { [SETTINGS]: 'closedPaths: ["customers/**"]\n' },
        { "customers/a.ts": "A1\n", "new/b.ts": "B1\n", ".env": "C1\n" },
      ),
    );
    onMain(desk, {
      [SETTINGS]: 'closedPaths: ["new/**"]\nskipLabel: 1\n',
    });

    expect((await desk.review()).code).toBe(0);

    const sent = JSON.stringify(desk.run.requests());
    for (const text of ["A1", "B1", "C1"]) expect(sent).not.toContain(text);
    const message = unbroken(desk.message());
    expect(message).toMatch(
      /Closed, so no model saw it: (?=.*customers\/a\.ts)(?=.*new\/b\.ts)(?=.*\.env)/,
    );
    expect(message).toContain(`${SETTINGS}, line `);
  });

  test("RULES-REVIEWERS: closed paths nobody can read stop the review, and the message names the line", async () => {
    const desk = await pullRequestDesk(
      name,
      [],
      divides({}, { "test/a.ts": "1\n", ".husky/pre-push": "exit 0\n" }),
    );
    onMain(desk, { [SETTINGS]: "version: 1\nclosedPaths: customers\n" });

    expect((await desk.review()).code).toBe(1);

    const message = onlySaid(desk);
    expect(message).toContain("**vizzori: the review did not happen.**");
    expect(unbroken(message)).toContain(
      "which files are closed cannot be read, in line 2 of the settings",
    );
    expect(unbroken(message)).toContain(
      "Correct it or remove it on the main branch. The review happens again with the next push, or when a person starts vizzori review again.",
    );
    expect(message).toContain("**Changed the check.**");
  });

  test.each([
    ["skills", "maxFindings: 2\n    skills: [sql]", 4],
    ["ladder", "maxFindings: 2\n    ladder: { first: strong }", 4],
    // The value above it is named first, and alone it would stop nothing.
    ["skills", "maxFindings: many\n    skills: [sql]", 4],
  ])(
    "RULES-REVIEWERS: a value in %s stops the review, because it does not work yet (%j)",
    async (field, fields, line) => {
      const desk = await pullRequestDesk(name, [], divides(bugs("mode: on")));
      onMain(desk, bugs(fields));

      const { code, err } = await desk.review();

      expect(code).toBe(1);
      expect(err).toContain("The review did not happen: ");
      const message = unbroken(onlySaid(desk));
      expect(message).toContain("**vizzori: the review did not happen.**");
      for (const text of [message, err])
        expect(text).toContain(
          `line ${line} of the settings gives reviewers.bugs.${field} a value. That comes later and does not work yet, so take the value out.`,
        );
    },
  );

  test("RULES-REVIEWERS: skills and a ladder without a value stop nothing", async () => {
    const desk = await pullRequestDesk(
      name,
      found,
      divides(bugs("skills: []\n    ladder:")),
    );

    expect((await desk.review()).code).toBe(0);
    expect(desk.message()).not.toContain("cannot be read");
  });

  test("RULES-REVIEWERS: a slip does not turn on a reviewer that was off", async () => {
    const desk = await pullRequestDesk(name, [], divides(bugs("mode: off")));
    onMain(desk, bugs("mode: of"));

    expect((await desk.review()).code).toBe(0);

    expect(onlySaid(desk)).toContain("Nothing was reviewed.");
  });

  /** The pull request goes to a branch with settings of its own, and main has these. */
  async function toSide(steps: readonly StubStep[], main: Files = {}) {
    const desk = await pullRequestDesk(name, steps, divides(main));
    const { repository, host } = desk;
    repository.git("switch", "--quiet", "--create", "side", "main");
    repository.write({
      [SETTINGS]: "branches: [side]\nreviewers: { bugs: { mode: off } }\n",
    });
    repository.commit();
    host.state.baseBranch = "side";
    return desk;
  }

  test("REVIEW-ROUND: a person gets a review of a pull request to a branch on no list, with the settings of main", async () => {
    const desk = await toSide(found, bugs("maxFindings: 2"));

    const { code, err } = await desk.review();

    expect(code).toBe(0);
    expect(err).not.toContain("Not reviewed");
    expect(desk.message()).toContain("**vizzori: 1 finding.**");
    expect(desk.message()).toContain(
      `settings of commit \`${desk.repository.git("rev-parse", "main")}\``,
    );
  });

  test("REVIEW-ROUND: a person gets it also while the newest settings have a mistake", async () => {
    const desk = await toSide(found, bugs("maxFindings: many"));

    expect((await desk.review()).code).toBe(0);

    expect(desk.message()).toContain("**vizzori: 1 finding.**");
    expect(desk.message()).toContain("**The settings cannot be read,**");
  });

  test("ARCH-SETTINGS-AT-BASE: a pull request to another branch hears nothing when nobody asked, whatever that branch says", async () => {
    const desk = await toSide([]);

    const { code, out, err } = await desk.review("--unasked");

    expect(code).toBe(0);
    expect(out).toBe("");
    expect(err.match(/^Not reviewed: it goes to side.*$/gm)).toHaveLength(1);
    expect(err).not.toContain("did not happen");
    expect(desk.run.requests()).toEqual([]);
    expect(desk.messages()).toEqual([]);
  });

  test("REVIEW-ROUND: while nobody can read the settings, a pull request to another branch gets one message", async () => {
    const desk = await pullRequestDesk(
      name,
      [],
      divides({ [SETTINGS]: 'branches: ["release/*"]\n' }),
    );
    onMain(desk, { [SETTINGS]: "branches: develop\n" });
    desk.repository.git("branch", "develop", "main");
    desk.host.state.baseBranch = "develop";

    for (const _ of ["once", "and not once more"]) {
      expect((await desk.review("--unasked")).code).toBe(1);
      expect(unbroken(onlySaid(desk))).toContain(
        "it goes to develop, and whether that branch is reviewed is not known",
      );
      expect(unbroken(onlySaid(desk))).toContain(`${SETTINGS}, line 1: `);
    }
  });

  test("REVIEW-ROUND: a branch that the settings of main name is reviewed like main", async () => {
    const desk = await pullRequestDesk(
      name,
      found,
      divides({ [SETTINGS]: 'branches: ["release/*"]\n' }),
    );
    const { repository, host } = desk;
    // It has commits of its own, and settings that count for nobody.
    repository.git("switch", "--quiet", "--create", "release/7", "main");
    repository.write(bugs("mode: off"));
    repository.commit();
    host.state.baseBranch = "release/7";

    expect((await desk.review()).code).toBe(0);

    expect(desk.message()).toContain("**vizzori: 1 finding.**");
    expect(desk.message()).toContain(
      `settings of commit \`${repository.git("rev-parse", "main")}\``,
    );
  });

  test("REVIEW-ROUND: a label skips the review, and the message says by which one", async () => {
    const desk = await pullRequestDesk(name, found);
    desk.host.state.labels = ["bug", "Vizzori-Skip"];

    // Whoever starts it: a person can take the label away.
    for (const who of [[], ["--unasked"]]) {
      const { code, err } = await desk.review(...who);
      expect(code).toBe(0);
      expect(err).toContain("Not reviewed: it has the label vizzori-skip.");
      const message = onlySaid(desk);
      expect(message).toContain("**vizzori: not reviewed.**");
      expect(message).toContain("has the label `vizzori-skip`");
    }

    desk.host.state.labels = ["bug"];
    expect((await desk.review()).code).toBe(0);
    expect(desk.message()).toContain("**vizzori: 1 finding.**");
  });

  test("REVIEW-ROUND: the message names the account that set the label, and calls nobody", async () => {
    const desk = await pullRequestDesk(name, []);
    const { state } = desk.host;
    state.labels = ["vizzori-skip"];
    state.labelled = [
      { label: "Vizzori-Skip", account: "first" },
      { label: "vizzori-skip", account: "first", removed: true },
      { label: "vizzori-skip", account: "sam.till" },
      { label: "bug", account: "other" },
    ];

    expect((await desk.review()).code).toBe(0);
    expect(onlySaid(desk)).toContain("The account `sam.till` set it.");

    state.labelled = [{ label: "vizzori-skip", account: "`@all` /merge" }];
    expect((await desk.review()).code).toBe(0);
    expect(onlySaid(desk)).toContain("which skips the review. Without");

    desk.host.trouble = ({ path }) =>
      /events/.test(path) ? { status: 403 } : undefined;
    expect((await desk.review()).code).toBe(0);
    expect(onlySaid(desk)).toContain("which skips the review. Without");
  });

  test("REVIEW-ROUND: whoever starts the review hears that it comes from a fork", async () => {
    const desk = await pullRequestDesk(name, []);
    desk.host.state.labels = ["vizzori-skip"];
    const heard = async (): Promise<boolean> =>
      (await desk.review()).err.includes("It comes from a fork");

    expect(await heard()).toBe(false);
    desk.host.state.fromFork = true;
    expect(await heard()).toBe(true);
    desk.host.state.fromFork = "gone";
    expect(await heard()).toBe(true);
  });

  test("RULES-REVIEWERS: a skipped pull request also says of which commit the settings are, when the newest cannot be read", async () => {
    const desk = await pullRequestDesk(
      name,
      [],
      divides(bugs("maxFindings: 2")),
    );
    const good = desk.repository.git("rev-parse", "main");
    onMain(desk, bugs("maxFindings: many"));
    desk.host.state.labels = ["vizzori-skip"];

    expect((await desk.review()).code).toBe(0);

    expect(onlySaid(desk)).toContain(
      `those of commit \`${good.slice(0, 12)}\` count`,
    );
  });

  test("REVIEW-ROUND: the main branch says which label it is", async () => {
    const desk = await pullRequestDesk(
      name,
      [],
      divides({ [SETTINGS]: "skipLabel: no robots\n" }),
    );
    desk.host.state.labels = ["no robots"];

    await desk.review();

    expect(onlySaid(desk)).toContain("has the label `no robots`");
  });

  test("RULES-REGISTERED-ONLY: nobody gets old settings by starting from an old commit", async () => {
    const desk = await pullRequestDesk(
      name,
      [...found, ...found],
      divides({
        [SETTINGS]: "branches: [old]\nreviewers:\n  bugs:\n    mode: off\n",
      }),
    );
    const { repository, host } = desk;
    repository.git("branch", "old", "main");
    const main = onMain(desk, {
      [SETTINGS]: "branches: [old]\nreviewers:\n  bugs:\n    mode: on\n",
    });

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
