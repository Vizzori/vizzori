import { expect, test } from "vitest";
import { pullRequestDesk } from "../host/pull-request-desk.ts";
import type { Say } from "../model/stub.ts";
import {
  branchOf,
  deskWith,
  DIVISION,
  findings,
  recordNamedIn,
  verdict,
} from "./command.ts";
import { unbroken } from "./message.ts";

const calls = (...parts: Say["parts"]): Say => ({ kind: "answer", parts });

const SECRET = "hunter2-hunter2";

/** A repository with two files the service closes, and one that the team closes itself. */
const withSecrets = () =>
  branchOf(
    {
      ".vizzori/review.yaml": 'closedPaths: ["config/prod.ts"]\n',
      "config/prod.ts": `export const password = "${SECRET}";\n`,
      "config/dev.ts": 'export const password = "";\n',
      "keys/server.pem": `${SECRET}\n`,
      ".env": "MODE=1\n",
      "src/price.ts": "export const share = (total, count) =>\n  total;\n",
    },
    {
      ".env": `MODE=1\nPASSWORD=${SECRET}\n`,
      "src/price.ts":
        "export const share = (total, count) =>\n  total / count;\n",
    },
  );

test("ARCH-NO-EXECUTION: a closed file reaches no model, neither in the change nor through a tool, and the result counts it", async () => {
  const look = calls(
    { tool: "read_file", input: { path: ".env" } },
    { tool: "read_file", input: { path: "config/prod.ts" } },
    { tool: "search", input: { pattern: "password" } },
    { tool: "search", input: { pattern: "hunter2", path: "keys/server.pem" } },
    { tool: "list_files", input: { recursive: true } },
  );
  const desk = await deskWith(
    [
      look,
      findings(DIVISION),
      calls({ tool: "search", input: { pattern: "h.nter2", regex: true } }),
      verdict("confirmed"),
    ],
    withSecrets(),
  );

  const ended = await desk.review();

  expect(ended.code).toBe(0);
  const sent = desk.run.requests().map(({ body }) => JSON.stringify(body));
  for (const body of sent) expect(body).not.toContain("hunter2-");
  // Whoever wants to know a name has to say it.
  for (const name of [".env", "config/prod.ts", "server.pem"])
    expect(sent[0]).not.toContain(name);
  expect(sent[0]).toContain("The change also touches one closed file.");
  expect(sent[1]).toContain(".env is closed.");
  expect(sent[1]).toContain("config/prod.ts is closed.");
  expect(sent[1]).toContain("config/dev.ts:1: export const password");
  expect(sent[1]).toContain("3 closed files were not searched.");
  expect(sent[1]).toContain("keys/server.pem is closed.");
  expect(sent[1]).toContain(
    "Not named here, because no tool opens it: 3 closed.",
  );
  expect(sent[1]).toContain("config/dev.ts (");
  for (const name of [".env", "config/prod.ts", "keys/server.pem"])
    expect(sent[1]).not.toContain(`${name} (`);
  expect(sent[3]).toContain("Nothing found.\\n3 closed files were not");

  expect(ended.out).toContain("read 1 of 2 files.");
  expect(ended.out).toContain("Closed, so no model saw it: .env");
  expect(ended.out).toContain(
    "3 closed files that a model asked for were not opened.",
  );
  const { record, text } = recordNamedIn(ended);
  expect(record).toMatchObject({
    files: {
      changed: ["src/price.ts"],
      closed: [".env"],
      closedAsked: [".env", "config/prod.ts", "keys/server.pem"],
    },
  });
  expect(text).not.toContain(SECRET);
});

test("ARCH-NO-EXECUTION: a change of closed files only costs nothing, and does not pass for an empty one", async () => {
  const desk = await deskWith(
    [],
    branchOf({ ".env": "A=1\n" }, { ".env": "A=2\n" }),
  );

  const { code, out } = await desk.review();

  expect(code).toBe(0);
  expect(out).toContain(
    "Nothing to review: every file that differs is closed.",
  );
  expect(desk.run.requests()).toEqual([]);
});

test("REVIEW-MESSAGE: the message names the closed files, and counts what was asked for and hidden", async () => {
  const desk = await pullRequestDesk(
    "GitHub",
    [
      calls({ tool: "read_file", input: { path: "keys/server.pem" } }),
      findings(),
    ],
    branchOf(
      { "keys/server.pem": `${SECRET}\n`, ".env": "A=1\n" },
      {
        ".env": `PASSWORD=${SECRET}\n`,
        "src/price.ts": 'const key = "ghp_a7Bq2Zx9a7Bq2Zx9a7Bq2Zx9a7Bq2Zx9";\n',
      },
    ),
  );

  await desk.review();

  const message = desk.message();
  expect(message).toContain("Read 1 of 2 changed files");
  expect(message).toContain("Closed, so no model saw it: .env");
  expect(message).toContain("1 closed file that a model asked for was not");
  expect(message).toContain("1 text that looks like a key was hidden");
  expect(message).not.toContain("hunter2");
  expect(message).not.toContain("ghp_");
});

test("ARCH-SINGLE-EGRESS: the message says where the hidden keys stand, also in a file whose name looks like one, and never what they are", async () => {
  const name = `ghp_${"b8Cr3Ay0".repeat(5)}`;
  const token = (at: number): string =>
    `ghp_${"a7Bq2Zx9".repeat(4)}${1000 + at}`;
  const lines = (count: number): string =>
    Array.from({ length: count }, (_, at) => `k("${token(at)}");\n`).join("");
  const desk = await pullRequestDesk(
    "GitHub",
    [findings()],
    branchOf({}, { [`a/${name}.ts`]: lines(1), "src/@all.ts": lines(11) }),
  );

  await desk.review();

  const message = unbroken(desk.message());
  expect(message).toContain("They stand in: ");
  expect(message).toContain(`a/${name}.ts:1`);
  // Nobody is called by it.
  expect(message).toContain("src/@·all.ts:1,");
  expect(message).toContain(", and 2 more");
  expect(message).not.toContain("ghp_a7Bq");
});

test("ARCH-NO-EXECUTION: the result says how many files are closed only because the change is too big", async () => {
  const many = (folder: string, text: string) =>
    Object.fromEntries(
      Array.from({ length: 1_001 }, (_, at) => [
        `${folder}/${at}.ts`,
        `${text}(${at});\n`,
      ]),
    );
  const desk = await pullRequestDesk(
    "GitHub",
    [findings()],
    branchOf(
      { ...many("src", "before"), ".env": "A=1\n" },
      { ...many("src", "after"), ...many("new", "added"), ".env": "A=2\n" },
    ),
  );

  const { code, out } = await desk.review();

  expect(code).toBe(0);
  const said =
    "1001 files are closed only because the change is too big to tell whether they hold what a closed file held.";
  expect(out).toContain(said);
  expect(unbroken(desk.message())).toContain(said);
  expect(JSON.stringify(desk.run.requests())).not.toContain("added(");
});

test("REVIEW-MESSAGE: a change of closed files only is not called an empty one", async () => {
  const desk = await pullRequestDesk(
    "GitHub",
    [],
    branchOf({ ".env": "A=1\n" }, { ".env": "A=2\n" }),
  );

  await desk.review();

  expect(desk.message()).toContain("Every file that differs is closed");
});

test("ARCH-SINGLE-EGRESS: a key in an open file is hidden from both agents, and the result counts it without its text", async () => {
  const token = `ghp_${"a7Bq2Zx9".repeat(5)}`;
  const old = "correct-horse-1";
  const desk = await deskWith(
    [
      calls(
        { tool: "read_file", input: { path: "src/old.ts" } },
        { tool: "search", input: { pattern: "password" } },
      ),
      findings(DIVISION),
      verdict("confirmed"),
    ],
    branchOf(
      { "src/old.ts": `connect({ password: "${old}" });\n` },
      { "src/price.ts": `const key = "${token}";\nshare = total / count;\n` },
    ),
  );

  const ended = await desk.review();

  expect(ended.code).toBe(0);
  const sent = desk.run.requests().map(({ body }) => JSON.stringify(body));
  for (const body of sent) {
    expect(body).not.toContain(token);
    expect(body).not.toContain(old);
    expect(body).toContain('+ 1 | const key = \\"[looks like a key]\\";');
    expect(body).toContain("+ 2 | share = total / count;");
  }
  expect(ended.out).toContain(
    "2 texts that look like a key were hidden from the model.",
  );
  const { record, text } = recordNamedIn(ended);
  expect(record).toMatchObject({
    maskedKeys: 2,
    masked: [
      { path: "src/price.ts", side: "new", line: 1 },
      { path: "src/old.ts", side: "new", line: 1 },
    ],
  });
  expect(ended.out).toContain("They stand in: src/price.ts:1, src/old.ts:1");
  expect(text).not.toContain(token);
  expect(text).not.toContain(old);
});
