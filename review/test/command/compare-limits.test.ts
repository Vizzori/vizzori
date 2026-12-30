import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, inject, test, vi } from "vitest";
import type { StubStep } from "../model/stub.ts";
import { findings } from "./command.ts";
import { pressCtrlC } from "./ctrl-c.ts";
import {
  about,
  oldPullRequest,
  replayDesk,
  same,
  SECRET,
} from "./replay-desk.ts";
import { PATIENCE_MS } from "../patience.ts";

const two = () => [
  oldPullRequest("apples").entry,
  oldPullRequest("pears").entry,
];
const both = [findings(about("apples")), findings(about("pears"))];

describe("what was compared is not paid for again", () => {
  test("the same call asks nothing more", async () => {
    const desk = await replayDesk([...both, same("yes"), same("no")], two());
    const first = await desk.replay("--runs", "1").ended;

    const second = await desk.replay("--runs", "1").ended;

    expect(first.out).toContain("This call cost $0.1120, $0.0120 of it");
    expect(second.out).toContain("This call cost $0.0000.");
    expect(second.out).toContain("Known bugs: 1 found, 1 missed, 0 open.");
    expect(desk.run.requests()).toHaveLength(4);
  });

  test("nor when the words are hard to write down", async () => {
    const hard =
      "- \"a\": #1 'b'\r\n  two  \n\n: | > & * ! % @ `c`\ttab \u200b\ud83d\ude00 ---\n";
    const old = oldPullRequest("apples");
    const bug = { path: "apples.ts", side: "new", from: 1, to: 1 };
    const desk = await replayDesk(
      [
        findings(about("apples", { problem: hard, consequence: "null" })),
        same("unsure"),
      ],
      [{ ...old.entry, bugs: [{ ...bug, failure: hard }] }],
    );
    await desk.replay("--runs", "1").ended;
    const before = desk.marks();
    // A person reads it in an editor, where this character does not show.
    expect(before.match(/\[U\+200B\]/g)).toHaveLength(2);
    await desk.replay("--runs", "1").ended;
    expect(desk.marks()).toBe(before);
    desk.decide("bug 1");

    const { out } = await desk.replay("--runs", "1").ended;

    expect(out).toContain("Known bugs: 1 found");
    expect(desk.run.requests()).toHaveLength(2);
  });

  test("a mark somebody deleted comes back, and is not paid for", async () => {
    const desk = await replayDesk(
      [findings(about("apples")), same("unsure")],
      [oldPullRequest("apples").entry],
    );
    await desk.replay("--runs", "1").ended;
    const before = desk.marks();
    rmSync(join(desk.folder, "marks.yaml"));

    const { out } = await desk.replay("--runs", "1").ended;

    expect(out).toContain("maybe bug 1\n");
    expect(desk.marks()).toBe(before);
    expect(desk.run.requests()).toHaveLength(2);
  });

  test("a bug that joins the set later is compared with what was found before", async () => {
    const old = oldPullRequest("apples");
    const desk = await replayDesk(
      [findings(about("apples")), same("yes")],
      [{ ...old.entry, bugs: [] }],
    );
    await desk.replay("--runs", "1").ended;
    desk.decide("worth fixing");

    desk.write([old.entry]);
    const { out } = await desk.replay("--runs", "1").ended;

    expect(out).toContain("bug 1, apples.ts:1: found, in 1 of 1 run\n");
  });

  test("also with what turned out to be another bug", async () => {
    const old = oldPullRequest("apples");
    const bug = { path: "apples.ts", side: "new", from: 1, to: 1 };
    const [first, second] = [
      { ...bug, failure: "The first." },
      { ...bug, failure: "The second." },
    ];
    const desk = await replayDesk(
      [findings(about("apples")), same("yes"), same("no", "yes")],
      [{ ...old.entry, bugs: [first] }],
    );
    await desk.replay("--runs", "1").ended;

    desk.write([{ ...old.entry, bugs: [first, second] }]);
    const { out } = await desk.replay("--runs", "1").ended;

    expect(out).toContain("bug 1, apples.ts:1: missed, in 0 of 1 run\n");
    expect(out).toContain("bug 2, apples.ts:1: found, in 1 of 1 run\n");
  });

  test("a bug that got another number keeps its mark", async () => {
    const old = oldPullRequest("apples");
    const bug = { path: "apples.ts", side: "new", from: 1, to: 1 };
    const known = { ...bug, failure: SECRET };
    const desk = await replayDesk(
      [findings(about("apples")), same("unsure")],
      [old.entry],
    );
    await desk.replay("--runs", "1").ended;
    desk.decide("bug 1");

    desk.write([
      { ...old.entry, bugs: [{ ...bug, failure: "Another." }, known] },
    ]);
    const { out } = await desk.replay("--runs", "1").ended;

    expect(out).toContain("bug 1, apples.ts:1: missed, in 0 of 1 run\n");
    expect(out).toContain("bug 2, apples.ts:1: found, in 1 of 1 run\n");
    expect(desk.run.requests()).toHaveLength(2);
  });
});

describe("REVIEW-FAIL-LOUD: what was not compared is not counted as missed", () => {
  test("one question fails, the next one is asked, and the next call repeats it", async () => {
    const desk = await replayDesk(
      [...both, { kind: "refusal" }, same("yes"), same("yes")],
      two(),
    );

    const { code, out, err } = await desk.replay("--runs", "1").ended;

    expect(code).toBe(1);
    expect(err).toContain("not complete: 1 finding was not compared");
    expect(err).toContain("the model refused");
    expect(out).toContain("Known bugs: 1 found, 0 missed, 1 open.");
    expect(out).toContain("Worth fixing: at least 1 of 2 findings");
    expect(out).toContain("1 was not compared");
    const again = await desk.replay("--runs", "1").ended;
    expect(again.code).toBe(0);
    expect(again.out).toContain("Known bugs: 2 found, 0 missed, 0 open.");
  });

  const unreadable: readonly (readonly [string, StubStep])[] = [
    ["an answer with a note too many", same("yes", "yes")],
    [
      "an answer about another note",
      {
        kind: "answer",
        parts: [{ text: '{"answers":[{"number":2,"why":"","same":"yes"}]}' }],
      },
    ],
    ["a word that is no answer", same("perhaps")],
    ["no answers", findings()],
  ];
  test.each(unreadable)("%s is asked for again", async (_name, step) => {
    const desk = await replayDesk(
      [findings(about("apples")), step, same("Yes")],
      [oldPullRequest("apples").entry],
    );

    const { code, out } = await desk.replay("--runs", "1").ended;

    expect(code).toBe(0);
    expect(out).toContain("Known bugs: 1 found");
    expect(desk.run.requests()).toHaveLength(3);
  });

  test("the pass is closed: nothing more is asked", async () => {
    const desk = await replayDesk(
      [...both, { kind: "error", status: 403 }, same("yes")],
      two(),
    );

    const { code, err } = await desk.replay("--runs", "1").ended;

    expect(code).toBe(1);
    expect(err).toMatch(/not complete: .*token/);
    expect(desk.run.requests()).toHaveLength(3);
  });

  test.skipIf(!inject("hearsCtrlC"))(
    "Ctrl+C ends the comparing, too (not where the tests were told to ignore it)",
    async () => {
      const desk = await replayDesk(
        [...both, { kind: "nothing", then: "silence" }, same("yes")],
        two(),
      );
      const { process: running, ended } = desk.replay("--runs", "1");
      await vi.waitFor(
        () => expect(desk.run.requests()).toHaveLength(3),
        PATIENCE_MS,
      );

      await pressCtrlC(running);

      const { code, out, err } = await ended;
      expect(code).toBe(1);
      expect(err).toContain("not complete: it was stopped");
      expect(out).toContain("Known bugs: 0 found, 0 missed, 2 open.");
      expect(desk.run.requests()).toHaveLength(3);
    },
  );

  test("a replay that was stopped earlier asks nothing", async () => {
    const desk = await replayDesk(
      [...both.slice(0, 1), { kind: "error", status: 402 }, same("yes")],
      two(),
    );

    const { err } = await desk.replay("--runs", "1").ended;

    expect(err).toMatch(/not complete: .*money/);
    expect(desk.run.requests()).toHaveLength(2);
  });
});

describe("REVIEW-LIMITS: comparing spends from the same budget", () => {
  test("no question begins that could go over it", async () => {
    const dear = {
      ...findings(about("apples")),
      // $2.60: less than one question may cost is left of $3.
      tokens: { input: 600_000, output: 10_000 },
    };
    const desk = await replayDesk(
      [dear, same("yes")],
      [oldPullRequest("apples").entry],
    );

    const { code, out, err } = await desk.replay("--budget", "3", "--runs", "1")
      .ended;

    expect(code).toBe(1);
    expect(err).toMatch(/not complete: .*budget of \$3\.00/);
    expect(out).toContain("Known bugs: 0 found, 0 missed, 1 open.");
    expect(desk.run.requests()).toHaveLength(1);
  });

  test("what a question cost is gone for the next one", async () => {
    // $2.48, of the $2.95 that are left after the run.
    const dear = { ...same("yes"), tokens: { input: 620_000, output: 1 } };
    const desk = await replayDesk(
      [
        findings(
          about("apples"),
          about("apples", { kind: "security", problem: "Other words." }),
        ),
        dear,
        same("yes"),
      ],
      [oldPullRequest("apples").entry],
    );

    const { err } = await desk.replay("--budget", "3", "--runs", "1").ended;

    expect(err).toContain("budget of $3.00");
    expect(desk.run.requests()).toHaveLength(2);
  });

  test("the runs may leave too little for another run and enough for comparing", async () => {
    const desk = await replayDesk(
      [findings(about("apples")), same("yes"), same("yes")],
      two(),
    );

    const { err, out } = await desk.replay("--budget", "3", "--runs", "1")
      .ended;

    expect(err).toContain("budget of $3.00");
    expect(out).toContain("Known bugs: 1 found, 0 missed, 1 open.");
    expect(desk.run.requests()).toHaveLength(2);
  });
});

describe("marks with a mistake cost nothing", () => {
  const mistakes: readonly (readonly [string, RegExp, string, string])[] = [
    [
      "a word nobody knows",
      /^ {2}verdict:.*$/m,
      "  verdict: maybe",
      "verdict must be",
    ],
    [
      "a bug that is not there",
      /^ {2}verdict:.*$/m,
      "  verdict: bug 2",
      "bug 2",
    ],
    ["a field that is gone", /^ {2}problem:.*\n/m, "", "problem must be"],
    ["no YAML", /^ {2}verdict:.*$/m, "  verdict: [", "marks.yaml"],
  ];
  test.each(mistakes)("%s", async (_name, from, to, told) => {
    const desk = await replayDesk(
      [findings(about("apples", { problem: "Short." })), same("unsure")],
      [oldPullRequest("apples").entry],
    );
    await desk.replay("--runs", "1").ended;
    desk.mark((text) => text.replace(from, to));

    const { code, out, err } = await desk.replay("--runs", "2").ended;

    expect(code).toBe(1);
    expect(out).toBe("");
    expect(err).toContain("The replay did not begin");
    expect(err).toContain("marks.yaml");
    expect(err).toContain(told);
    expect(desk.run.requests()).toHaveLength(2);
  });

  test("a bug whose words changed is not guessed", async () => {
    const old = oldPullRequest("apples");
    const desk = await replayDesk(
      [findings(about("apples")), same("unsure")],
      [old.entry],
    );
    await desk.replay("--runs", "1").ended;
    desk.decide("bug 1");
    const bug = { path: "apples.ts", side: "new", from: 1, to: 1 };
    desk.write([{ ...old.entry, bugs: [{ ...bug, failure: "Another." }] }]);

    const { code, err } = await desk.replay("--runs", "1").ended;

    expect(code).toBe(1);
    expect(err).toContain("bug 1 is not in the set any more");
  });

  test("one finding with two marks", async () => {
    const desk = await replayDesk(
      [findings(about("apples")), same("unsure")],
      [oldPullRequest("apples").entry],
    );
    await desk.replay("--runs", "1").ended;
    desk.mark((text) => text + text);

    const { code, err } = await desk.replay("--runs", "1").ended;

    expect(code).toBe(1);
    expect(err).toContain("is there twice");
  });

  test("a stored comparison that cannot be read is named", async () => {
    const desk = await replayDesk(
      [findings(about("apples")), same("yes")],
      [oldPullRequest("apples").entry],
    );
    await desk.replay("--runs", "1").ended;
    const results = join(desk.folder, "results");
    const [reviewer = ""] = readdirSync(results);
    const compared = join(results, reviewer, "compared");
    const [name = ""] = readdirSync(compared);
    writeFileSync(join(compared, name), "{");

    const { code, err } = await desk.replay("--runs", "1").ended;

    expect(code).toBe(1);
    expect(err).toContain(`${name} cannot be read`);
    expect(existsSync(join(compared, name))).toBe(true);
    expect(desk.run.requests()).toHaveLength(2);
  });
});
