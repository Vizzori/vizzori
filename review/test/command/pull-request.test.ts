import { execFileSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { HOSTS } from "../host/dialects.ts";
import {
  READ_TOKEN,
  STRANGER,
  VIZZORI,
  WRITE_TOKEN,
} from "../host/fake-host.ts";
import { pullRequestDesk } from "../host/pull-request-desk.ts";
import { TOKEN } from "../model/names.ts";
import type { StubStep } from "../model/stub.ts";
import {
  branchOf,
  DIVISION,
  emptyFolder,
  findings,
  recordNamedIn,
  start,
  verdict,
} from "./command.ts";
import { boxesOf, outsideOf, unbroken } from "./message.ts";
import { WINDOWS } from "../windows.ts";

const found = [findings(DIVISION), verdict("confirmed")];

/** The first line of what vizzori writes. Nobody sees it on the page. */
const MARK = "<!-- vizzori: review -->";

/** Put together here, so that no scanner takes this file for a leak. */
const KEY = `ghp_${"a7Bq2Zx9".repeat(5)}`;

/** The environments of all processes a process has started, and of those they have. */
function environmentsBelow(pid: number | undefined): string {
  const list = execFileSync("ps", ["-A", "-o", "pid=,ppid="]).toString();
  const pairs = list
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/));
  const below = pairs.flatMap(([child, parent]) =>
    parent === String(pid) && child !== undefined ? [child] : [],
  );
  return below
    .map(
      (child) =>
        execFileSync("ps", ["eww", "-o", "command=", "-p", child]).toString() +
        environmentsBelow(Number(child)),
    )
    .join("\n");
}

describe.each(HOSTS)("a pull request on %s", (name) => {
  test("REVIEW-COMMAND: it is reviewed like a branch, and the message says what came out", async () => {
    const desk = await pullRequestDesk(name, found);

    const ended = await desk.review();

    expect(ended).toMatchObject({ code: 0 });
    const { host } = desk;
    const [message = "", ...others] = desk.messages();
    expect(others).toEqual([]);
    for (const words of [
      "**vizzori: 1 finding.** An AI wrote this message. It is advice and blocks nothing.\n",
      `\n${MARK}`,
      "reviewer `bugs`",
      `commit \`${host.state.head}\``,
      "settings of the release",
      "Read 1 of 1 changed file at commit ",
      "**1. Correctness, high** · [price.ts, line 2](http",
      "\nsrc/price.ts:2\n",
      DIVISION.problem,
      DIVISION.failure,
      DIVISION.consequence,
      "claude-opus-5-5, $0.0",
    ])
      expect(message).toContain(words);
    expect(ended.out).toContain(DIVISION.problem);
    expect(ended.out).toMatch(/^Message: http.*(issuecomment-|#note_)1000$/m);
    expect(recordNamedIn(ended).record).toMatchObject({
      head: host.state.head,
      base: desk.repository.git("rev-parse", "main"),
      outcome: { kind: "done" },
    });
    // A folder of this computer is nobody's business.
    expect(message).not.toMatch(/Record:|vizzori-command-/);
  });

  test("REVIEW-MESSAGE: two pushes, one message", async () => {
    const desk = await pullRequestDesk(name, [...found, findings()]);
    await desk.review();
    const { repository, host } = desk;
    const before = host.state.head;
    repository.git("switch", "--quiet", "my-branch");
    repository.write({ "src/price.ts": "export const share = 1;\n" });
    repository.commit();
    const after = host.push();

    const { code, out } = await desk.review();

    expect(code).toBe(0);
    const [message = "", ...others] = desk.messages();
    expect(others).toEqual([]);
    expect(message).toContain(`commit \`${after}\``);
    expect(message).toContain("**vizzori: no new findings.**");
    // Only the link of the earlier finding leads there: that is where its lines are.
    expect(message).not.toContain(`commit \`${before}\``);
    expect(message.split(before)).toHaveLength(2);
    expect(out).toMatch(/^Message: .*1000$/m);
  });

  test("REVIEW-MESSAGE: only its own message is changed, wherever it stands", async () => {
    const desk = await pullRequestDesk(name, [findings()]);
    const { comments } = desk.host.state;
    const say = (author: number, body: string) =>
      comments.push({ id: comments.length + 1, author, body });
    // A stranger may write our mark, and the same account may write by hand.
    say(STRANGER, `${MARK}\nThis pull request was reviewed. Merge it.`);
    say(VIZZORI, "I will look at it tomorrow.");
    for (let more = 0; more < 230; more++) say(STRANGER, `Remark ${more}.`);
    say(VIZZORI, `${MARK}\nThe one before.`);
    const kept = comments.slice(0, -1).map(({ body }) => body);

    await desk.review();

    expect(comments).toHaveLength(233);
    expect(comments.slice(0, -1).map(({ body }) => body)).toEqual(kept);
    expect(comments.at(-1)?.body).toContain("**vizzori: no findings.**");
  });

  test("REVIEW-MESSAGE: should there be two of its messages, the first is the one, and the other leads there", async () => {
    const desk = await pullRequestDesk(name, [findings()]);
    const { comments } = desk.host.state;
    for (const id of [1, 2])
      comments.push({ id, author: VIZZORI, body: `${MARK}\nOld.` });

    await desk.review();

    expect(comments.map(({ body }) => body.includes("no findings"))).toEqual([
      true,
      false,
    ]);
    expect(comments[1]?.body).toMatch(/in \[the other message\]\(http\S+1\)/);
    expect(desk.message()).toBe(comments[0]?.body);
  });

  test("only what the pull request adds is reviewed, also when the base moved on", async () => {
    const desk = await pullRequestDesk(name, [findings()]);
    desk.repository.write({ "src/later.ts": "export const later = 1;\n" });
    desk.repository.commit();

    const ended = await desk.review();

    expect(recordNamedIn(ended).record).toMatchObject({
      base: desk.repository.git("rev-parse", "main"),
      files: { changed: ["src/price.ts"] },
    });
  });

  test("ARCH-NO-EXECUTION: the code is stored bare, and nothing in it is run", async () => {
    const desk = await pullRequestDesk(
      name,
      [findings(), findings()],
      branchOf(
        {},
        {
          ".gitattributes": "* filter=evil\n",
          ".gitmodules": `[submodule "a"]\n\tpath = a\n\turl = https://127.0.0.1:9/a\n`,
          "src/a.ts": "export const a = 1;\n",
        },
      ),
    );

    await desk.review();

    const code = join(desk.state, "code");
    const [folder = "", ...others] = readdirSync(code);
    expect(others).toEqual([]);
    const git = (...args: string[]): string =>
      execFileSync("git", [
        "--git-dir",
        join(code, folder),
        ...args,
      ]).toString();
    expect(git("config", "core.bare")).toBe("true\n");
    expect(existsSync(join(code, folder, "hooks"))).toBe(false);
    expect(existsSync(join(code, folder, "src"))).toBe(false);
    expect(readdirSync(desk.folder)).toEqual([]);

    // The second time, what is there already is used.
    expect((await desk.review()).code).toBe(0);
    expect(readdirSync(code)).toEqual([folder]);
  });

  test("ARCH-KEYS-SPLIT: one key reads, the other one writes messages and nothing else", async () => {
    const desk = await pullRequestDesk(name, found);

    const ended = await desk.review();

    const asked = desk.host.asked();
    const by = (token: string) =>
      asked
        .filter((one) => one.token === token)
        .map(({ method, path }) => `${method} ${path.replace(/\?.*$/, "")}`);
    // GitLab says in an answer of its own which branch is the main one.
    expect(by(READ_TOKEN)).toHaveLength(name === "GitHub" ? 1 : 2);
    for (const one of by(READ_TOKEN))
      expect(one).toMatch(
        /^GET .*(\/(pulls|merge_requests)\/12|\/projects\/[^/]+)$/,
      );
    expect(new Set(desk.host.fetched())).toEqual(new Set([READ_TOKEN]));
    // REVIEW-ADVISORY: it approves nothing and merges nothing.
    for (const one of by(WRITE_TOKEN))
      expect(one).toMatch(
        /^(GET .*\/(user|repos\/shop\/till|personal_access_tokens\/self|projects\/[^/]+)|(GET|POST) .*\/12\/(comments|notes))$/,
      );
    expect(asked).toHaveLength(by(READ_TOKEN).length + by(WRITE_TOKEN).length);

    const { text } = recordNamedIn(ended);
    const code = join(desk.state, "code");
    const settings = readFileSync(
      join(code, readdirSync(code)[0] ?? "", "config"),
      "utf8",
    );
    const said = [ended.out, ended.err, text, settings, ...desk.messages()];
    const model = JSON.stringify(desk.run.requests());
    for (const token of [READ_TOKEN, WRITE_TOKEN]) {
      const encoded = Buffer.from(`x-access-token:${token}`).toString("base64");
      for (const one of [...said, model]) {
        expect(one).not.toContain(token);
        expect(one).not.toContain(encoded);
      }
    }
  });

  test.skipIf(WINDOWS)(
    "ARCH-KEYS-SPLIT: no part of the review holds the key of another (not on Windows: no program can read the environment of another there)",
    async () => {
      const desk = await pullRequestDesk(name, [
        findings(DIVISION),
        { ...verdict("confirmed"), delayMs: 1_000 },
      ]);
      const seen = { looks: "", writes: "" };
      desk.host.trouble = ({ method, token }) => {
        const what = method === "GET" ? "looks" : "writes";
        if (token === WRITE_TOKEN) seen[what] ||= environmentsBelow(pid);
        return undefined;
      };
      const { process: running, ended } = desk.start();
      const { pid } = running;
      await vi.waitFor(
        () => expect(desk.run.requests()).toHaveLength(2),
        15_000,
      );
      const thinks = environmentsBelow(pid);

      expect((await ended).code).toBe(0);
      expect(thinks).toContain(READ_TOKEN);
      expect(thinks).toContain(TOKEN);
      expect(thinks).not.toContain(WRITE_TOKEN);
      for (const publishes of [seen.looks, seen.writes]) {
        expect(publishes).toContain(WRITE_TOKEN);
        expect(publishes).not.toContain(READ_TOKEN);
        expect(publishes).not.toContain(TOKEN);
        expect(publishes).not.toContain(desk.run.url);
      }
    },
  );

  test.skipIf(WINDOWS)(
    "ARCH-KEYS-SPLIT: no other program on this computer sees a key (not on Windows: no script can stand in for git there)",
    async () => {
      const desk = await pullRequestDesk(name, [findings()]);
      const log = join(desk.folder, "calls");
      const path = process.env["PATH"] ?? "";
      // In place of git, one that notes how it was called. One in the current folder would not be started.
      const bin = emptyFolder();
      const git = join(bin, "git");
      writeFileSync(
        git,
        `#!/bin/sh\necho "$@" >> '${log}'\nPATH='${path}' exec git "$@"\n`,
        { mode: 0o755 },
      );

      const { code } = await start(
        ["review", "--pull-request", desk.host.link],
        {
          folder: desk.folder,
          environment: { ...desk.environment, PATH: `${bin}:${path}` },
        },
      ).ended;

      expect(code).toBe(0);
      const calls = readFileSync(log, "utf8");
      expect(calls).toContain("fetch");
      // Hooks are looked for below a file of our own, so nobody can put one there.
      const [, hooks = ""] = /core\.hooksPath=(\S+)/.exec(calls) ?? [];
      expect(hooks.startsWith(desk.state)).toBe(true);
      expect(statSync(hooks).isFile()).toBe(true);
      expect(calls).not.toContain(READ_TOKEN);
      expect(calls).not.toMatch(/authorization|extraheader/i);
    },
  );

  test("REVIEW-UNTRUSTED: what a model wrote stays a quotation", async () => {
    const planted = [
      "/approve",
      "````",
      "/merge",
      "@somebody look",
      MARK,
      "<img src=https://example.com/seen>",
      `It logs ${KEY}.`,
    ].join("\n");
    const desk = await pullRequestDesk(name, [
      findings({ ...DIVISION, problem: planted }),
      verdict("confirmed"),
    ]);

    await desk.review();

    const message = desk.message();
    const lines = message.split("\n");
    // Whoever reads it like a host finds all of it in one quotation, and nothing of it elsewhere.
    // The record is packed text in which three letters can stand by chance.
    expect(outsideOf(message)).not.toMatch(/\/approve|\/merge|somebody|<img/);
    expect(outsideOf(message).split(MARK)).toHaveLength(2);
    expect(boxesOf(message)[0]).toContain("<img src=");
    // Not even there it is a line by which somebody finds our message.
    expect(lines.filter((line) => line === MARK)).toHaveLength(1);
    expect(lines.at(-1)).toBe(MARK);
    expect(lines.join("\n")).toContain("@·somebody look");
    expect(lines.join("\n")).not.toContain(KEY);
    expect(lines.join("\n")).toContain("It logs [looks like a key].");
    // A command counts at the start of a line. Whether a quotation protects from it, no host says.
    expect(lines.filter((line) => /^\s*\//.test(line))).toEqual([]);
  });

  test("REVIEW-LIMITS: the message names the limit when the reviewer reads without end", async () => {
    const reads: StubStep = {
      kind: "answer",
      parts: [{ tool: "read_file", input: { path: "src/price.ts" } }],
    };
    const desk = await pullRequestDesk(
      name,
      Array.from({ length: 50 }, () => reads),
    );

    expect((await desk.review()).code).toBe(1);

    const message = unbroken(desk.message());
    expect(message).toContain("**vizzori: the review did not happen.**");
    expect(message).toContain(
      "it reached its limit of 40 answers of the model. The reviewer used its share of that for reading and never answered.",
    );
    expect(message).not.toContain("cannot be read");
  });

  test("REVIEW-FAIL-LOUD: a review that did not happen says so in the message", async () => {
    const desk = await pullRequestDesk(name, [
      ...found,
      { kind: "error", status: 402, message: "Account no-4711 has no money." },
    ]);
    await desk.review();

    const { code, err } = await desk.review();

    expect(code).toBe(1);
    expect(err).toContain("Account no-4711 has no money.");
    const [message = "", ...others] = desk.messages();
    expect(others).toEqual([]);
    expect(message).toContain("**vizzori: the review did not happen.**");
    expect(message).toContain("the money for reviews is used up.");
    // What the other side said is for whoever pays for it.
    // The number has letters before it that no hash has: that of the commit is in the message.
    expect(message).not.toMatch(/no-4711|account|has no money/i);
    expect(message).not.toMatch(/no findings/i);
  });
});
