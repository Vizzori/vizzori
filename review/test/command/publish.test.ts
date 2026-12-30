import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { HOSTS } from "../host/dialects.ts";
import { READ_TOKEN } from "../host/fake-host.ts";
import {
  pullRequestDesk,
  type PullRequestDesk,
} from "../host/pull-request-desk.ts";
import {
  branchOf,
  DIVISION,
  findings,
  recordNamedIn,
  start,
  verdict,
  type Ended,
} from "./command.ts";

const OTHER = {
  ...DIVISION,
  from_line: 1,
  to_line: 1,
  problem: "Nobody says what a share is.",
};
const both = [
  findings(DIVISION, OTHER),
  verdict("confirmed"),
  verdict("confirmed"),
];

/** Without the variables whose names hold one of these words. */
const without = (
  { environment }: PullRequestDesk,
  words: RegExp,
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(environment).filter(([name]) => !words.test(name)),
  );

/** The review alone, by somebody who holds no key that writes. */
const reviewOnly = (desk: PullRequestDesk): Promise<Ended> =>
  start(["review", "--pull-request", desk.host.link, "--no-message"], {
    folder: desk.folder,
    environment: without(desk, /WRITE/),
  }).ended;

/** The message alone, by somebody who holds no key that reads and knows no model. */
const publish = (desk: PullRequestDesk, record: string): Promise<Ended> =>
  start(
    ["review", "publish", "--pull-request", desk.host.link, "--record", record],
    { folder: desk.folder, environment: without(desk, /READ|MODEL/) },
  ).ended;

/** What is in a record, for a test that forges one. */
interface Forged {
  startedAt: string;
  settings: { maxFindings: number };
  head: string;
  format: number;
  findings: {
    finding: { place: { from: number; to: number } };
    verification: object;
  }[];
  selection: { shown: ForgedFinding[]; leftOut: ForgedFinding[] };
}

interface ForgedFinding {
  kind: string;
  place: { path: string; from: number; to: number };
  alsoAt: object[];
  failure: { untrusted: string };
}

/** The second of two findings, changed by whoever took over the part that thinks. */
const forgeries: Readonly<Record<string, (record: Forged) => void>> = {
  "nobody gave a verdict": ({ findings: [first, second] }) => {
    // In the order of the lines, so the other one comes first.
    for (const one of [first, second])
      if (one?.finding.place.from === 1)
        one.verification = {
          kind: "not verified",
          because: { kind: "stopped", by: "time" },
        };
  },
  "outside the diff": (record) => {
    for (const { place } of [
      ...record.findings.map(({ finding }) => finding),
      ...record.selection.shown,
    ])
      if (place.from === 1) Object.assign(place, { from: 200, to: 200 });
  },
  "no failure named": ({ selection }) => {
    for (const { place, failure } of selection.shown)
      if (place.from === 1) failure.untrusted = " \n";
  },
  "left out, and nobody gave a verdict": (record) => {
    const { shown, leftOut } = record.selection;
    leftOut.push(...shown.splice(0, 1));
    record.findings = record.findings.filter(
      ({ finding }) => finding.place.from !== 1,
    );
  },
  "one more place that nobody confirmed": ({ selection }) => {
    for (const { place, alsoAt } of selection.shown)
      if (place.from === 1) alsoAt.push({ ...place, side: "old" });
  },
  // Confirmed as well, but the lines there are others.
  "one more place of another finding": ({ selection }) => {
    for (const { place, alsoAt } of selection.shown)
      if (place.from === 1) alsoAt.push({ ...place, from: 2, to: 2 });
  },
  "never proposed": (record) => {
    record.findings = record.findings.filter(
      ({ finding }) => finding.place.from !== 1,
    );
  },
};

describe.each(HOSTS)("%s: the message as a step of its own", (name) => {
  test("ARCH-KEYS-SPLIT: a review without a message needs no key that writes", async () => {
    const desk = await pullRequestDesk(name, both);

    const { code, out } = await reviewOnly(desk);

    expect(code).toBe(0);
    expect(out).toContain(DIVISION.problem);
    expect(out).not.toContain("Message:");
    expect(desk.messages()).toEqual([]);
    expect(new Set(desk.host.asked().map(({ token }) => token))).toEqual(
      new Set([READ_TOKEN]),
    );
  });

  test("ARCH-KEYS-SPLIT: the message is written with one key, and asks no model", async () => {
    const desk = await pullRequestDesk(name, both);
    const { file } = recordNamedIn(await reviewOnly(desk));
    const before = desk.host.asked().length;

    const { code, out, err } = await publish(desk, file);

    expect(err).toBe("");
    expect(code).toBe(0);
    expect(out).toMatch(/^Message: http:.*\n$/);
    const [message = "", ...others] = desk.messages();
    expect(others).toEqual([]);
    expect(message).toContain(DIVISION.problem);
    expect(message).toContain(OTHER.problem);
    expect(message).toContain(desk.repository.git("rev-parse", "my-branch"));
    expect(desk.run.requests()).toHaveLength(3);
    const tokens = desk.host.asked().slice(before);
    expect(tokens.map(({ token }) => token)).not.toContain(READ_TOKEN);
  });

  test("ARCH-PUBLISH-CHECKS: a forged result is not published", async () => {
    const desk = await pullRequestDesk(name, both);
    const { text } = recordNamedIn(await reviewOnly(desk));

    for (const [what, forge] of Object.entries(forgeries)) {
      const record: Forged = JSON.parse(text);
      forge(record);
      const file = join(desk.folder, `${what}.json`);
      writeFileSync(file, JSON.stringify(record));

      const { code, err } = await publish(desk, file);

      const [message = "", ...others] = desk.messages();
      expect(others).toEqual([]);
      const notice =
        "1 finding did not pass the last check. It is only in the record.";
      // It passed the same check once before, so something is wrong with us, and that is no success.
      expect({
        what,
        code,
        warned: err === `${notice}\n`,
        noticed: message.includes(notice),
        forged: message.includes(OTHER.problem),
        other: message.includes(DIVISION.problem),
      }).toEqual({
        what,
        code: 1,
        warned: true,
        noticed: true,
        forged: false,
        other: true,
      });
    }
  });

  test("ARCH-PUBLISH-CHECKS: a record of another commit is not published", async () => {
    const desk = await pullRequestDesk(name, [...both, findings()]);
    const { file, text } = recordNamedIn(await reviewOnly(desk));
    desk.repository.git("switch", "--quiet", "my-branch");
    desk.repository.write({ "src/more.ts": "export const more = 1;\n" });
    desk.repository.commit();
    desk.host.push();
    await reviewOnly(desk);
    const unknown = join(desk.folder, "unknown.json");
    writeFileSync(
      unknown,
      text.replaceAll(/"head": "[0-9a-f]+"/g, `"head": "${"0".repeat(40)}"`),
    );

    for (const one of [file, unknown]) {
      const { code, err } = await publish(desk, one);

      expect(code).toBe(1);
      expect(err).toContain(
        "The message was not written: the newest commit that was fetched is another one.",
      );
    }
    expect(desk.messages()).toEqual([]);
  });
});

test("ARCH-PUBLISH-CHECKS: a forged result shows no more than the release allows, and keeps no later one out", async () => {
  const lines = Array.from({ length: 12 }, (_, at) => at + 1);
  const desk = await pullRequestDesk(
    "GitLab",
    [
      findings(
        ...lines.map((line) => ({
          ...DIVISION,
          path: "a.ts",
          from_line: line,
          to_line: line,
        })),
      ),
      ...lines.map(() => verdict("confirmed")),
      findings(),
    ],
    branchOf({}, { "a.ts": lines.map((line) => `count(${line});\n`).join("") }),
  );
  const { file, text } = recordNamedIn(await reviewOnly(desk));
  const record: Forged = JSON.parse(text);
  record.settings.maxFindings = 1_000;
  record.startedAt = "2999-01-01T00:00:00.000Z";
  // The same one twice is still one.
  record.selection.shown.push(...record.selection.shown);
  writeFileSync(file, JSON.stringify(record));

  expect((await publish(desk, file)).code).toBe(0);

  expect(desk.message()).toContain("**vizzori: 10 findings.**");
  expect(desk.message()).toContain(
    "2 more were left out, because a review shows at most 10.",
  );

  expect((await desk.review()).code).toBe(0);
  expect(desk.message()).toContain("no new findings");
});

test("REVIEW-FAIL-LOUD: a file that is no record is refused, and writes nothing", async () => {
  const desk = await pullRequestDesk("GitHub", both);
  const { text } = recordNamedIn(await reviewOnly(desk));
  const files: Readonly<Record<string, string>> = {
    "half.json": text.slice(0, 500),
    "old.json": text.replace('"format": 4', '"format": 3'),
    "kind.json": text.replaceAll('"correctness"', '"style"'),
    "time.json": text.replace(/"startedAt": "/, '"startedAt": "soon '),
    "file.json": text.replace(
      '"sources": {',
      '"sources": { "file": "@somebody",',
    ),
    "list.json": "[]",
  };
  for (const [file, content] of Object.entries(files))
    writeFileSync(join(desk.folder, file), content);

  const ends = await Promise.all(
    [...Object.keys(files), "missing.json"].map(async (file) => ({
      file,
      ...(await publish(desk, file)),
    })),
  );

  for (const { file, code, err } of ends) {
    expect(code).toBe(1);
    expect(err).toMatch(/^The message was not written: /);
    expect(err).toContain(file);
  }
  // Whoever updated in between made no mistake.
  expect(ends.find(({ file }) => file === "old.json")?.err).toContain(
    "has the format 3, and this version of vizzori cannot read it.",
  );
  expect(desk.messages()).toEqual([]);
});

test("REVIEW-UNTRUSTED: the reason why there was no review is cleaned as well", async () => {
  const desk = await pullRequestDesk("GitLab", []);
  const [commit, settings] = ["a".repeat(40), "b".repeat(40)];
  const options = [
    `--reason=there is no field @somebody\n/approve`,
    `--commit=${commit}`,
    `--settings=${settings}`,
  ];

  const { code } = await start(
    ["review", "publish", "--pull-request", desk.host.link, ...options],
    { folder: desk.folder, environment: without(desk, /READ|MODEL/) },
  ).ended;

  expect(code).toBe(0);
  const [message = ""] = desk.messages();
  expect(message).toContain(`commit \`${commit}\``);
  expect(message).toContain(`settings of commit \`${settings}\``);
  expect(message).toContain("the review did not happen.");
  expect(message).toContain("there is no field @·somebody");
  expect(message).toMatch(/^ *· \/approve$/m);
});

test("a message has either a record or a reason", async () => {
  const desk = await pullRequestDesk("GitHub", []);
  const wrong: readonly (readonly string[])[] = [
    [],
    ["--record", ""],
    ["--record", "a.json", "--reason", "it broke"],
    ["--reason", "it broke"],
    ["--reason", "it broke", "--commit", "main"],
    ["--reason", "it broke", "--commit", "a".repeat(40), "--settings", "main"],
    ["--check", "--record", "a.json"],
  ];

  const ends = await Promise.all(
    wrong.map(
      (args) =>
        start(
          ["review", "publish", "--pull-request", desk.host.link, ...args],
          {
            folder: desk.folder,
            environment: desk.environment,
          },
        ).ended,
    ),
  );

  for (const { code, err } of ends) {
    expect(code).toBe(2);
    expect(err).toContain("usage: vizzori review --base");
  }
  expect(desk.host.asked()).toEqual([]);
});
