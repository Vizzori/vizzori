import { expect, test } from "vitest";
import type { Say } from "../model/stub.ts";
import {
  branchOf,
  deskWith,
  DIVISION,
  findings,
  recordNamedIn,
  verdict,
} from "./command.ts";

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
  expect(sent[0]).toContain("## .env (changed)\\n\\nClosed: no agent");
  expect(sent[1]).toContain(".env is closed.");
  expect(sent[1]).toContain("config/prod.ts is closed.");
  expect(sent[1]).toContain("config/dev.ts:1: export const password");
  expect(sent[1]).toContain("3 closed files were not searched.");
  expect(sent[1]).toContain("keys/server.pem is closed.");
  expect(sent[1]).toContain("keys/server.pem (closed, no tool opens it)");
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
  expect(record).toMatchObject({ maskedKeys: 2 });
  expect(text).not.toContain(token);
  expect(text).not.toContain(old);
});
