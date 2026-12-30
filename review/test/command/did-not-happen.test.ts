import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, inject, test, vi } from "vitest";
import type { StubStep } from "../model/stub.ts";
import {
  BRANCHES,
  branchOf,
  deskWith,
  divides,
  DIVISION,
  emptyFolder,
  findings,
  recordNamedIn,
  start,
  verdict,
  type Ended,
} from "./command.ts";
import { pressCtrlC } from "./ctrl-c.ts";
import { PATIENCE_MS } from "../patience.ts";

/** Why there was no review. It is said where errors go, and nothing looks like a result. */
function whyNot({ code, out, err }: Ended): string {
  if (code !== 1 || out !== "" || /no findings/i.test(err))
    throw new Error(`this looks like a review: ${code}\n${out}\n${err}`);
  const [, why] = /^The review did not happen: (.*)$/ms.exec(err) ?? [];
  if (why === undefined) throw new Error(`it does not say so: ${err}`);
  return why;
}

const error = (status: 402 | 403, message: string): StubStep => ({
  kind: "error",
  status,
  message,
});

const reads = (tokens: { input: number; output: number }): StubStep => ({
  kind: "answer",
  parts: [
    { text: JSON.stringify({ findings: [DIVISION] }) },
    { tool: "read_file", input: { path: "src/price.ts" } },
  ],
  tokens,
});

describe("REVIEW-FAIL-LOUD: the reason is named, and the record has it", () => {
  const cases: readonly (readonly [string, StubStep, RegExp, object])[] = [
    [
      "the money ran out",
      error(402, "The team has used its budget."),
      /money for the model is spent[^]*The team has used its budget\./,
      { kind: "failed", reason: "budget spent" },
    ],
    [
      "the pass was closed",
      error(403, "This pass is closed."),
      /did not accept the token/,
      { kind: "failed", reason: "pass closed" },
    ],
    [
      "the model refused",
      { kind: "refusal" },
      /the model refused/,
      { kind: "failed", reason: "model refused" },
    ],
    [
      "REVIEW-LIMITS: one answer costs more than a review may",
      reads({ input: 1_000_000, output: 0 }),
      /limit of \$3\.00[^]*claude-opus-5-5, \$4\.0000, /,
      { kind: "stopped", by: "money" },
    ],
  ];
  test.each(cases)("%s", async (_name, step, why, outcome) => {
    const desk = await deskWith([step, findings()]);

    const ended = await desk.review();

    expect(whyNot(ended)).toMatch(why);
    expect(desk.run.requests()).toHaveLength(1);
    expect(recordNamedIn(ended).record).toMatchObject({
      outcome,
      attempts: [{}],
      findings: [],
    });
  });

  test("REVIEW-LIMITS: the model asks for one more file, without end", async () => {
    const step = reads({ input: 10, output: 10 });
    const desk = await deskWith(Array.from({ length: 50 }, () => step));

    const ended = await desk.review();

    // It was told twice that nothing more comes, and nothing on the way to it forbids the next call.
    expect(whyNot(ended)).toMatch(
      /^it reached its limit of 40 answers of the model\. The reviewer used its share of that for reading and never answered\.\n/,
    );
    expect(ended.err).not.toContain("cannot be read");
    expect(recordNamedIn(ended).record).toMatchObject({
      outcome: { kind: "stopped", by: "turns", onlyRead: true },
      files: { stoppedEarly: true },
    });
    expect(desk.run.requests()).toHaveLength(27);
    for (const { body } of desk.run.requests())
      expect(body).not.toHaveProperty("tool_choice");
  });

  test("REVIEW-LIMITS: it is the money that such a model uses up for reading", async () => {
    const dear = reads({ input: 520_000, output: 0 });
    const cheap = reads({ input: 10, output: 10 });
    const desk = await deskWith([dear, cheap, cheap, cheap]);

    const ended = await desk.review();

    expect(whyNot(ended)).toMatch(
      /^it reached its limit of \$3\.00\. The reviewer used its share of that for reading and never answered\.\n/,
    );
    expect(recordNamedIn(ended).record).toMatchObject({
      outcome: { kind: "stopped", by: "money", onlyRead: true },
    });
    expect(desk.run.requests()).toHaveLength(3);
  });

  test("REVIEW-LIMITS: no answer comes before the last one it may give", async () => {
    const step = reads({ input: 10, output: 10 });
    const desk = await deskWith(
      [step, step, step],
      branchOf(
        {
          ".vizzori/review.yaml":
            "reviewers: { bugs: { limits: { turns: 2 } } }\n",
        },
        { "src/price.ts": "share = total / count;\n" },
      ),
    );

    const ended = await desk.review();

    expect(whyNot(ended)).toMatch("limit of 2 answers");
    expect(desk.run.requests()).toHaveLength(2);
  });

  test("REVIEW-LIMITS: the time runs out", async () => {
    const desk = await deskWith([{ kind: "nothing", then: "silence" }]);

    const ended = await desk.review("--time-limit", "1");

    expect(whyNot(ended)).toMatch("limit of 1 s");
    expect(recordNamedIn(ended).record).toMatchObject({
      outcome: { kind: "stopped", by: "time" },
      settings: { limits: { timeMs: 1_000 } },
      sources: { limits: { timeMs: { from: "command line" } } },
    });
  });

  test("nobody listens at the address of the model", async () => {
    const { repository, environment } = await deskWith([]);

    const { ended } = start(["review", ...BRANCHES, "--time-limit", "2"], {
      folder: repository.folder,
      environment: {
        ...environment,
        VIZZORI_MODEL_URL: "http://127.0.0.1:9",
        // The first pause is longer than what is left, so nobody waits for it.
        VIZZORI_PAUSE_PERCENT: "100",
      },
    });

    expect(whyNot(await ended)).toMatch("the model did not answer");
  });
});

test.skipIf(!inject("hearsCtrlC"))(
  "Ctrl+C ends the review at once, and the record says so (not where the tests were told to ignore it)",
  async () => {
    const desk = await deskWith([{ kind: "nothing", then: "silence" }]);
    const { process: running, ended } = desk.start();
    await vi.waitFor(
      () => expect(desk.run.requests()).toHaveLength(1),
      PATIENCE_MS,
    );

    await pressCtrlC(running);
    const asked = performance.now();
    const end = await ended;

    expect(whyNot(end)).toMatch("it was stopped");
    expect(performance.now() - asked).toBeLessThan(2_000);
    expect(desk.run.requests()).toHaveLength(1);
    // The provider may charge for a request nobody waited for, and it never said how much.
    expect(end.err).toContain("claude-opus-5-5, at least $0.0000, ");
    expect(recordNamedIn(end).record).toMatchObject({
      outcome: { kind: "stopped", by: "cancelled" },
      costKnown: false,
    });
  },
);

describe("what is missing is named before anything is sent", () => {
  test("a branch that does not exist", async () => {
    const { run, repository, environment } = await deskWith([]);

    const { ended } = start(
      ["review", "--base", "main", "--head", "my-brunch\u001b[2J"],
      { folder: repository.folder, environment },
    );

    expect(whyNot(await ended)).toMatch(
      /no branch or commit my-brunch\[U\+001B\]/,
    );
    expect(run.requests()).toEqual([]);
  });

  test("a name that git would take for an order", async () => {
    const { repository, environment } = await deskWith([]);

    const { ended } = start(["review", "--base=--all", "--head=main"], {
      folder: repository.folder,
      environment,
    });

    expect(whyNot(await ended)).toMatch("no branch or commit --all");
  });

  test("a folder without a repository", async () => {
    const { environment } = await deskWith([]);

    const { ended } = start(["review", ...BRANCHES], {
      folder: emptyFolder(),
      environment,
    });

    expect(whyNot(await ended)).toMatch("not in a git repository");
  });

  test.each(["VIZZORI_MODEL_URL", "VIZZORI_MODEL_TOKEN"])(
    "the setting %s",
    async (name) => {
      const { run, repository, environment } = await deskWith([]);

      const { ended } = start(["review", ...BRANCHES], {
        folder: repository.folder,
        environment: { ...environment, [name]: "" },
      });

      expect(whyNot(await ended)).toMatch(name);
      expect(run.requests()).toEqual([]);
    },
  );

  test("two branches with nothing in common", async () => {
    const repository = divides();
    repository.git("switch", "--quiet", "--orphan", "alone");
    repository.commit();
    const desk = await deskWith([], repository);

    const ended = await desk.review("--head", "alone");

    expect(whyNot(ended)).toMatch("no commit in common");
  });
});

describe("REVIEW-FAIL-LOUD: a review without a record does not count", () => {
  test("no place for it: nothing is sent", async () => {
    const desk = await deskWith([findings(DIVISION)]);
    const file = join(emptyFolder(), "a-file");
    writeFileSync(file, "");

    const ended = await desk.review("--record", join(file, "run.json"));

    expect(whyNot(ended)).toMatch("its record cannot be stored");
    expect(desk.run.requests()).toEqual([]);
  });

  test("the place is gone when the review ends: what was found is not shown", async () => {
    const slow: StubStep = {
      kind: "answer",
      parts: [{ text: JSON.stringify({ findings: [DIVISION] }) }],
      delayMs: 1_000,
    };
    const desk = await deskWith([slow, verdict("confirmed")]);
    const { ended } = desk.start();
    await vi.waitFor(
      () => expect(desk.run.requests()).toHaveLength(1),
      PATIENCE_MS,
    );

    rmSync(desk.records, { recursive: true });

    const end = await ended;
    expect(whyNot(end)).toMatch("its record cannot be stored");
    expect(end.err).not.toContain("Record: ");
  });

  test("without a place of its own it goes to the home folder, not into the repository", async () => {
    const { repository, environment } = await deskWith([findings()]);
    const home = emptyFolder();

    const { ended } = start(["review", ...BRANCHES], {
      folder: repository.folder,
      environment: {
        ...environment,
        XDG_STATE_HOME: "",
        HOME: home,
        // The same on Windows.
        USERPROFILE: home,
      },
    });

    const { file } = recordNamedIn(await ended);
    expect(dirname(file)).toBe(join(home, ".local/state/vizzori/runs"));
    expect(repository.git("status", "--porcelain")).toBe("");
  });

  test("a file that is there already is not written over", async () => {
    const desk = await deskWith([findings()]);
    const folder = emptyFolder();
    const file = join(folder, "run.json");

    const first = await desk.review("--record", file);
    const second = await desk.review("--record", file);

    expect(first.code).toBe(0);
    expect(recordNamedIn(first).file).toBe(file);
    expect(whyNot(second)).toMatch("it is there already");
    expect(readdirSync(folder)).toEqual(["run.json"]);
    expect(desk.run.requests()).toHaveLength(1);
  });
});

test("what the command cannot understand is refused", async () => {
  const folder = emptyFolder();
  const wrong: readonly (readonly string[])[] = [
    [],
    ["revue"],
    ["review"],
    ["review", "--base", "main"],
    ["review", ...BRANCHES, "--fast"],
    ["review", ...BRANCHES, "--unasked"],
    ["review", ...BRANCHES, "src"],
    ["review", ...BRANCHES, "--time-limit", "soon"],
  ];

  const ends = await Promise.all(
    wrong.map((args) => start(args, { folder }).ended),
  );

  for (const { code, out, err } of ends) {
    expect(code).toBe(2);
    expect(err).toContain("usage: vizzori review --base");
    expect(out).toBe("");
  }
});

test("REVIEW-COMMAND: help says what the command needs, and is no error", async () => {
  const folder = emptyFolder();
  const { code, out, err } = await start(["--help"], { folder }).ended;

  expect(code).toBe(0);
  expect(out).toContain("usage: vizzori review --base");
  expect(out).toContain("VIZZORI_MODEL_URL");
  expect(err).toBe("");
  expect(existsSync(join(folder, "vizzori"))).toBe(false);
});
