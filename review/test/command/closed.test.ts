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

test("REVIEW-OUTBOUND: a closed file reaches no model, neither in the change nor through a tool, and the result counts it", async () => {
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

test("REVIEW-OUTBOUND: a change of closed files only costs nothing, and does not pass for an empty one", async () => {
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
