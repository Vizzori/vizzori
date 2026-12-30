import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { branchOf, deskWith, findings } from "./command.ts";
import {
  about,
  oldPullRequest,
  replayDesk,
  same,
  SECRET,
} from "./replay-desk.ts";

const bodies = (requests: readonly { readonly body: unknown }[]): string[] =>
  requests.map(({ body }) => JSON.stringify(body));

describe("REVIEW-REPLAY: the reviewer runs on a set of old pull requests", () => {
  test("each one the configured number of times, and one time each first", async () => {
    const [apples, pears] = [oldPullRequest("apples"), oldPullRequest("pears")];
    const desk = await replayDesk(
      [
        findings(about("apples")),
        findings(),
        findings(),
        findings(about("pears"), about("pears", { kind: "security" })),
        same("yes"),
      ],
      [apples.entry, { ...pears.entry, bugs: [] }],
    );

    const { code, out, err } = await desk.replay("--runs", "2").ended;

    expect(code).toBe(0);
    expect(out).toContain("4 of 4 runs happened.");
    expect(out).toContain("apples: 2 of 2 runs, findings 1, 0; 1 known bug\n");
    expect(out).toContain("pears: 2 of 2 runs, findings 0, 2; no known bug\n");
    // 10,000 tokens in at $4 for a million, and 500 out at $20.
    expect(out).toContain(
      "A run cost $0.0500 on average and $0.0500 at most.\nThis call cost $0.2060, $0.0060 of it for comparing.\n",
    );
    expect(err).toContain("apples, run 1 of 2: 1 finding, $0.0500, ");
    const asked = bodies(desk.run.requests());
    expect(
      asked
        .slice(0, 4)
        .map((body) => (body.includes("apples()") ? "apples" : "pears")),
    ).toEqual(["apples", "pears", "apples", "pears"]);
    expect(desk.results()).toEqual([
      "apples-1.json",
      "apples-2.json",
      "pears-1.json",
      "pears-2.json",
    ]);
  });

  test("three times, when nobody says how often", async () => {
    const desk = await replayDesk(
      [findings(), findings(), findings()],
      [oldPullRequest("apples").entry],
    );

    const { out } = await desk.replay().ended;

    expect(out).toContain("3 of 3 runs happened.");
  });

  test("the reviewer hears nothing of the known bugs, and nothing of a set", async () => {
    const desk = await replayDesk(
      [findings()],
      [oldPullRequest("apples").entry],
    );

    await desk.replay("--runs", "1").ended;

    const [body = ""] = bodies(desk.run.requests());
    expect(body).toContain("apples()");
    expect(body).not.toContain(SECRET);
    expect(body).not.toMatch(/known|replay/i);
  });

  test("the old repositories stay as they were", async () => {
    const old = oldPullRequest("apples");
    const before = readdirSync(old.repository.folder, { recursive: true });
    const desk = await replayDesk([findings()], [old.entry]);

    await desk.replay("--runs", "1").ended;

    expect(readdirSync(old.repository.folder, { recursive: true })).toEqual(
      before,
    );
  });
});

describe("what is paid for is not run again", () => {
  test("a second call adds the runs that are missing", async () => {
    const desk = await replayDesk(
      [findings(), findings(about("apples")), same("yes")],
      [oldPullRequest("apples").entry],
    );

    await desk.replay("--runs", "1").ended;
    const second = await desk.replay("--runs", "2").ended;
    const third = await desk.replay("--runs", "2").ended;

    expect(second.out).toContain("2 of 2 runs happened, 1 of them before.");
    expect(second.out).toContain("findings 0, 1;");
    expect(second.out).toContain("This call cost $0.0560, ");
    expect(third.code).toBe(0);
    expect(third.out).toContain("2 of 2 runs happened, 2 of them before.");
    expect(third.out).toContain("This call cost $0.0000.");
    expect(desk.run.requests()).toHaveLength(3);
  });

  test("a call for fewer runs counts no more of them", async () => {
    const desk = await replayDesk(
      [findings(), findings(about("apples")), same("yes")],
      [oldPullRequest("apples").entry],
    );
    await desk.replay("--runs", "2").ended;

    const { out } = await desk.replay("--runs", "1").ended;

    expect(out).toContain("1 of 1 runs happened, 1 of them before.");
    expect(out).toContain("bug 1, apples.ts:1: missed, in 0 of 1 run\n");
  });

  test("REVIEW-FAIL-LOUD: a run that did not happen is not counted, and the next call repeats it", async () => {
    const desk = await replayDesk(
      [{ kind: "refusal" }, findings(), findings()],
      [oldPullRequest("apples").entry, oldPullRequest("pears").entry],
    );

    const first = await desk.replay("--runs", "1").ended;
    const second = await desk.replay("--runs", "1").ended;

    expect(first.code).toBe(1);
    expect(first.err).toContain(
      "apples, run 1 of 1: did not happen: the model refused",
    );
    expect(first.err).toContain("The replay is not complete");
    expect(first.out).toContain("1 of 2 runs happened.");
    expect(first.out).toContain("apples: 0 of 1 runs; 1 known bug\n");
    expect(second.code).toBe(0);
    expect(second.out).toContain("2 of 2 runs happened, 1 of them before.");
    expect(desk.results()).toEqual([
      "apples-1.json",
      "apples-2.json",
      "pears-1.json",
    ]);
  });

  test("a run on other commits is another run", async () => {
    const [apples, pears] = [oldPullRequest("apples"), oldPullRequest("pears")];
    const desk = await replayDesk([findings(), findings()], [apples.entry]);

    await desk.replay("--runs", "1").ended;
    desk.write([{ ...pears.entry, id: "apples" }]);
    const { out } = await desk.replay("--runs", "1").ended;

    expect(out).toContain("1 of 1 runs happened.");
    expect(desk.run.requests()).toHaveLength(2);
  });

  const damages: readonly (readonly [string, (text: string) => string])[] = [
    ["it is cut", (text) => text.slice(0, -20)],
    [
      "a field is missing",
      (text) => text.replace(/^ {2}"costKnown"/m, '  "cost"'),
    ],
    ["it is of another format", (text) => text.replace(": 4,", ": 3,")],
  ];
  test.each(damages)(
    "a result that cannot be read stops the replay before it costs anything: %s",
    async (_name, damage) => {
      const desk = await replayDesk(
        [findings()],
        [oldPullRequest("apples").entry],
      );
      await desk.replay("--runs", "1").ended;
      const results = join(desk.folder, "results");
      const [reviewer = ""] = readdirSync(results);
      const file = join(results, reviewer, "apples-1.json");
      const text = readFileSync(file, "utf8");
      expect(damage(text)).not.toBe(text);
      writeFileSync(file, damage(text));

      const { code, out, err } = await desk.replay("--runs", "1").ended;

      expect(code).toBe(1);
      expect(err).toContain("apples-1.json cannot be read");
      expect(out).toBe("");
      expect(desk.run.requests()).toHaveLength(1);
    },
  );
});

describe("ARCH-NO-EXECUTION: what a repository closes is closed to a replay, too", () => {
  const SETTINGS = ".vizzori/review.yaml";
  const HIDDEN = "s3cret-of-a-customer";
  /** The pull request changes a file that is closed when `then` or `now` says so. */
  const closedBy = (then: string, now?: string) => {
    const repository = branchOf(
      { [SETTINGS]: then },
      { "customers/acme.ts": `${HIDDEN}();\n`, "src/a.ts": "open();\n" },
    );
    const entry = {
      id: "old",
      repository: repository.folder,
      base: repository.git("rev-parse", "main"),
      head: repository.git("rev-parse", "my-branch"),
      bugs: [],
    };
    repository.git("switch", "--quiet", "main");
    if (now !== undefined) {
      repository.write({ [SETTINGS]: now });
      repository.commit();
    }
    return entry;
  };

  test.each([
    ["at the time of the pull request", 'closedPaths: ["customers"]\n', ""],
    ["today", "version: 1\n", 'closedPaths: ["customers"]\n'],
  ])("%s", async (_when, then, now) => {
    const desk = await replayDesk([findings()], [closedBy(then, now)]);

    const { code } = await desk.replay("--runs", "1").ended;

    expect(code).toBe(0);
    const [asked = ""] = bodies(desk.run.requests());
    expect(asked).toContain("open();");
    expect(asked).not.toContain(HIDDEN);
    expect(asked).not.toContain("acme");
  });

  test("a file closed since the last replay: the old results do not count, and what they said goes to no model", async () => {
    const repository = branchOf(
      {},
      { "customers/acme.ts": "one();\n", "src/a.ts": "open();\n" },
    );
    const said = "The customer Acme pays twice.";
    const desk = await replayDesk(
      [
        findings(about("customers/acme", { problem: said })),
        findings(about("src/a")),
      ],
      [
        {
          id: "old",
          repository: repository.folder,
          base: repository.git("rev-parse", "main"),
          head: repository.git("rev-parse", "my-branch"),
          bugs: [],
        },
      ],
    );
    await desk.replay("--runs", "1").ended;
    expect(desk.marks()).toContain(said);
    repository.git("switch", "--quiet", "main");
    repository.write({ [SETTINGS]: 'closedPaths: ["customers"]\n' });
    repository.commit();

    const second = await desk.replay("--runs", "1").ended;
    const third = await desk.replay("--runs", "1").ended;

    expect(second.err).toContain("old, run 1 of 1:");
    expect(second.out).toContain("1 of 1 runs happened.");
    expect(third.out).toContain("1 of 1 runs happened, 1 of them before.");
    const sent = bodies(desk.run.requests());
    expect(sent).toHaveLength(2);
    expect(sent[1]).not.toContain("Acme");
    expect(desk.results()).toEqual(["old-1.json", "old-2.json"]);
  });

  test("and when nobody can tell what is closed, it does not begin", async () => {
    const desk = await replayDesk(
      [],
      [closedBy("version: 1\n", "closedPath: [customers]\n")],
    );

    const { code, err } = await desk.replay("--runs", "1").ended;

    expect(code).toBe(1);
    expect(err).toMatch(
      /did not begin: old: at commit .*which files are closed cannot be read, in line 1/,
    );
    expect(desk.run.requests()).toEqual([]);
  });
});

test("ARCH-SAME-REVIEW: a replay asks the model the same as a review of the same change", async () => {
  const { repository, entry } = oldPullRequest("apples");
  const read = {
    kind: "answer",
    parts: [{ tool: "read_file", input: { path: "README.md" } }],
    stop: "tool_use",
  } as const;
  const steps = [read, findings()];
  const here = await deskWith(steps, repository);
  const old = await replayDesk(steps, [entry]);

  const review = await here.review();
  await old.replay("--runs", "1").ended;

  expect(review.code).toBe(0);
  const asked = bodies(here.run.requests());
  expect(asked).toHaveLength(2);
  expect(bodies(old.run.requests())).toEqual(asked);
});
