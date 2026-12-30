import { writeFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { expect, test } from "vitest";
import { DIALECTS, HOSTS, type HostName } from "../host/dialects.ts";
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
import { listedIn, recordLineOf } from "./message.ts";

const YES = verdict("confirmed");

/** What leads to the code, for each finding that has a number. */
const linksIn = (message: string): readonly string[] =>
  listedIn(message).map(
    ({ line }) => /\*\* · (.*?)(?: · first shown .*)?$/.exec(line)?.[1] ?? "",
  );

/** The page of the project, as the host names it. */
const pageOf = (desk: PullRequestDesk, name: HostName): string =>
  `${desk.host.url}/${DIALECTS[name].git.replace(/\.git$/, "")}`;

const about = (path: string, line: number, more: object = {}) => ({
  ...DIVISION,
  path,
  from_line: line,
  to_line: line,
  ...more,
});

const begin = (desk: PullRequestDesk, ...args: string[]): Promise<Ended> =>
  start(["review", ...args], {
    folder: desk.folder,
    environment: desk.environment,
  }).ended;

const FORMS = {
  GitHub: { page: "blob", range: "#L1-L2" },
  GitLab: { page: "-/blob", range: "#L1-2" },
} as const;

test.each(HOSTS)(
  "REVIEW-MESSAGE: each finding has a link to its lines in the commit reviewed, on %s",
  async (name) => {
    const desk = await pullRequestDesk(name, [
      findings(DIVISION, {
        ...DIVISION,
        from_line: 1,
        kind: "security",
        severity: "low",
      }),
      YES,
      YES,
    ]);
    const { page, range } = FORMS[name];
    const file = `${pageOf(desk, name)}/${page}/${desk.host.state.head}/src/price.ts`;

    await desk.review();

    const message = desk.message();
    expect(listedIn(message).map(({ box }) => box.split("\n")[0])).toEqual([
      "src/price.ts:2",
      "src/price.ts:1-2",
    ]);
    // In the quotation nobody could click on it.
    expect(linksIn(message)).toEqual([
      `[price.ts, line 2](${file}#L2)`,
      `[price.ts, lines 1-2](${file}${range})`,
    ]);
  },
);

test("REVIEW-MESSAGE: a removed line is shown where it was, under the name the file had", async () => {
  const lines = Array.from({ length: 9 }, (_, at) => `check(${at});\n`);
  const desk = await pullRequestDesk(
    "GitHub",
    [findings(about("src/new.ts", 5, { side: "old" })), YES],
    branchOf({ "src/old.ts": lines.join("") }, { "src/more.ts": "more();\n" }),
  );
  const { repository } = desk;
  const base = repository.git("rev-parse", "main");
  repository.write({ "README.md": "A bigger shop.\n" });
  repository.commit();
  repository.git("switch", "--quiet", "my-branch");
  repository.git("mv", "src/old.ts", "src/new.ts");
  repository.write({ "src/new.ts": lines.toSpliced(4, 1).join("") });
  repository.commit();
  repository.git("switch", "--quiet", "main");
  desk.host.push();

  await desk.review();

  // The main branch is further by now, and its lines may be others.
  expect(linksIn(desk.message())).toEqual([
    `[new.ts, line 5](${pageOf(desk, "GitHub")}/blob/${base}/src/old.ts#L5)`,
  ]);
});

test("REVIEW-INCREMENTAL: an earlier finding leads to the commit its lines are those of", async () => {
  const twice = findings(about("a.ts", 1), about("a.ts", 3));
  const desk = await pullRequestDesk(
    "GitHub",
    [
      ...[twice, YES, YES],
      ...[findings(about("b.ts", 1)), YES],
      ...[findings(about("a.ts", 2), about("a.ts", 4)), YES, YES],
    ],
    branchOf({}, { "a.ts": "same();\nother();\nsame();\n" }),
  );
  const page = `${pageOf(desk, "GitHub")}/blob`;
  const first = desk.host.state.head;
  const inA = (commit: string, one: number, two: number): string =>
    [one, two]
      .map((line) => `[a.ts, line ${line}](${page}/${commit}/a.ts#L${line})`)
      .join(", ");
  await desk.review();
  expect(linksIn(desk.message())).toEqual([inA(first, 1, 3)]);

  const second = desk.push({ "b.ts": "b();\n" });
  await desk.review();

  const inB = `[b.ts, line 1](${page}/${second}/b.ts#L1)`;
  expect(linksIn(desk.message())).toEqual([inB]);
  // Also when the last review did not find it.
  expect(desk.message()).toContain(
    `- Correctness, high · ${inA(first, 1, 3)} · `,
  );

  const third = desk.push({ "a.ts": "first();\nsame();\nother();\nsame();\n" });
  await desk.review();

  expect(linksIn(desk.message())).toEqual([inA(third, 2, 4)]);
  expect(desk.message()).toContain(`- Correctness, high · ${inB} · `);
});

test("REVIEW-MESSAGE: without a finding there is no link", async () => {
  const desk = await pullRequestDesk("GitHub", [findings()]);

  await desk.review();

  expect(desk.message()).toContain("**vizzori: no findings.**");
  expect(desk.message()).not.toContain("](");
});

test.each(HOSTS)(
  "REVIEW-UNTRUSTED: the name of a file does nothing in a link, on %s",
  async (name) => {
    const path = "src/@somebody](http:x.invalid) <b>\n/approve ?a#1 100%é.md";
    const desk = await pullRequestDesk(
      name,
      [findings(about(JSON.stringify(path), 1)), YES],
      branchOf({}, { [path]: "one\n" }),
    );

    await desk.review();

    const message = desk.message();
    // A page that shows such a file as a text for people has no lines to go to.
    expect(linksIn(message)).toEqual([
      `[line 1](${pageOf(desk, name)}/${FORMS[name].page}/${desk.host.state.head}/src/%40somebody%5D%28http%3Ax.invalid%29%20%3Cb%3E%0A/approve%20%3Fa%231%20100%25%C3%A9.md?plain=1#L1)`,
    ]);
    expect(message).not.toContain("@somebody");
    expect(message).not.toMatch(/^\s*\/approve/m);
  },
);

test("REVIEW-UNTRUSTED: a name that looks like a key is in no link, and not in what the message remembers", async () => {
  // Put together here, so that nobody takes it for a leak.
  const key = `ghp_${"a1B2c3D4e5".repeat(4).slice(0, 36)}`;
  const path = `src/${key}.ts`;
  const desk = await pullRequestDesk(
    "GitHub",
    [findings(about(path, 1), about("src/price.ts", 1)), YES, YES],
    branchOf({}, { [path]: "one();\n", "src/price.ts": "two();\n" }),
  );

  await desk.review();

  const message = desk.message();
  expect(linksIn(message)).toEqual([
    "line 1 (no link)",
    expect.stringMatching(/^\[price\.ts, line 1\]\(\S+\/src\/price\.ts#L1\)$/),
  ]);
  const [, , , packed = ""] = recordLineOf(message).split(" ");
  const inside = inflateRawSync(Buffer.from(packed, "base64")).toString("utf8");
  expect(inside).toContain("src/price.ts#L1");
  expect(message + inside).not.toContain(key.slice(4));
});

test("ARCH-PUBLISH-CHECKS: a forged record cannot have the message remember what nobody saw", async () => {
  const desk = await pullRequestDesk("GitHub", [findings(DIVISION), YES]);
  const link = ["--pull-request", desk.host.link];
  const { file, text } = recordNamedIn(
    await begin(desk, ...link, "--no-message"),
  );
  const forged = { ...JSON.parse(text), outcome: { kind: "off" } };
  writeFileSync(file, JSON.stringify(forged));

  await begin(desk, "publish", ...link, "--record", file);

  expect(desk.message()).toContain("Nothing was reviewed.");
  expect(linksIn(desk.message())).toEqual([]);
  writeFileSync(file, text);

  await begin(desk, "publish", ...link, "--record", file);

  expect(desk.message()).toContain("**vizzori: 1 finding.**");
  expect(desk.message()).not.toContain("Shown before");
});
