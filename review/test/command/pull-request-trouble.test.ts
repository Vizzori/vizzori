import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { DIALECTS, HOSTS, type HostName } from "../host/dialects.ts";
import {
  READ_TOKEN,
  WRITE_TOKEN,
  type Asked,
  type FakeHost,
  type Reply,
} from "../host/fake-host.ts";
import {
  pullRequestDesk,
  type PullRequestDesk,
} from "../host/pull-request-desk.ts";
import { answerTo } from "../../src/command/command.ts";
import {
  DIVISION,
  findings,
  recordNamedIn,
  start,
  verdict,
  type Ended,
} from "./command.ts";
import { unbroken } from "./message.ts";

const CLI = new URL("../../src/cli.ts", import.meta.url);

const found = [findings(DIVISION), verdict("confirmed")];

const writes = ({ method }: Asked): boolean => method !== "GET";
/** The way to the message is tried before, with the other key. */
const reads = ({ token }: Asked): boolean => token === READ_TOKEN;
const always =
  (reply: Reply, when: (asked: Asked) => boolean): FakeHost["trouble"] =>
  (asked) =>
    when(asked) ? reply : undefined;

/** Nothing was paid for, and nothing was written. */
function nothingBegan(desk: PullRequestDesk): void {
  expect(desk.run.requests()).toEqual([]);
  expect(desk.host.asked().filter(writes)).toEqual([]);
}

describe.each(HOSTS)("%s: what can go wrong", (name) => {
  const before: readonly (readonly [
    string,
    (desk: PullRequestDesk) => void,
    RegExp,
  ])[] = [
    [
      "the key does not open it",
      ({ host }) => (host.trouble = always({ status: 401 }, reads)),
      /the pull request cannot be read: .* did not accept the token/,
    ],
    [
      "there is no such pull request, or the key may not see it",
      ({ host }) => (host.trouble = always({ status: 404 }, reads)),
      /cannot be read: .* nothing there, or the token may not see it/,
    ],
    [
      "the host sends us elsewhere",
      ({ host }) =>
        (host.trouble = always(
          { status: 301, headers: { location: "http://127.0.0.1:9/" } },
          reads,
        )),
      /cannot be read: .* moved/,
    ],
    [
      "the answer is not one we know",
      ({ host }) =>
        (host.trouble = always({ status: 200, body: "<html>" }, reads)),
      /cannot be read: .* an answer that cannot be read/,
    ],
    [
      "it is closed already",
      ({ host }) => (host.state.open = false),
      /the pull request is not open/,
    ],
    [
      "its base is gone",
      ({ host }) => (host.state.baseBranch = "gone"),
      /its code cannot be fetched/,
    ],
    [
      "the other key does not open it",
      ({ host }) =>
        (host.trouble = always(
          { status: 401 },
          ({ token }) => token === WRITE_TOKEN,
        )),
      /the message cannot be written: .* did not accept the token/,
    ],
  ];
  test.each(before)("%s: no model is asked", async (_name, spoil, why) => {
    const desk = await pullRequestDesk(name, found);
    spoil(desk);

    const { code, out, err } = await desk.review();

    expect({ code, out }).toEqual({ code: 1, out: "" });
    expect(err).toContain("The review did not happen: ");
    expect(err).toMatch(why);
    nothingBegan(desk);
  });
});

/** Nothing was paid for, and the one message says why. */
function saysThatItsHeadIsNotThere(desk: PullRequestDesk): void {
  expect(desk.run.requests()).toEqual([]);
  expect(desk.messages()).toHaveLength(1);
  expect(desk.message()).toContain("the review did not happen.");
  expect(unbroken(desk.message())).toContain(
    "its head changed while it was read, or the code host does not hand it out yet.",
  );
}

/** Leaves a message about a review that found nothing, and then somebody pushes. */
async function afterNoFindings(name: HostName): Promise<PullRequestDesk> {
  const desk = await pullRequestDesk(name, [findings()]);
  expect((await desk.review()).code).toBe(0);
  expect(desk.message()).toMatch(/no findings/i);
  desk.push({ "src/more.ts": "export const more = 1;\n" });
  return desk;
}

describe.each(HOSTS)("%s: a review that breaks outside the model", (name) => {
  test("REVIEW-FAIL-LOUD: the code cannot be fetched, and the message of the commit before gives way", async () => {
    const desk = await afterNoFindings(name);
    // The key would go along to the other address.
    desk.host.state.gitMoved = true;

    const { code, err } = await desk.review();

    expect(code).toBe(1);
    expect(err).toMatch(
      /The review did not happen: its code cannot be fetched/,
    );
    expect(desk.message()).toContain(desk.host.state.head);
    expect(desk.message()).toMatch(/did not happen/);
    expect(desk.message()).toContain("its code cannot be fetched.");
    expect(desk.message()).not.toMatch(/no findings/i);
    // What git said names folders of this computer.
    expect(desk.message()).not.toMatch(/fatal|vizzori-command-/);
    expect(desk.run.requests()).toHaveLength(1);
  });

  test("REVIEW-FAIL-LOUD: the step that reviews is killed, and the message says that something broke", async () => {
    const desk = await afterNoFindings(name);
    const { head } = desk.host.state;

    const { code, err } = await throughProgram(
      desk,
      "--no-message",
      `process.send({ kind: "began", commit: "${head}", beganAt: Date.now() }, () => process.kill(process.pid, "SIGKILL"));`,
    );

    expect(code).toBe(1);
    expect(err).not.toContain("Record: ");
    expect(desk.message()).toContain(head);
    expect(desk.message()).toMatch(/did not happen/);
    expect(desk.message()).toContain("something broke on the way.");
    expect(desk.message()).not.toMatch(/no findings/i);
  });

  test("REVIEW-FAIL-LOUD: the step that writes is killed, and the review that was paid for is printed", async () => {
    const desk = await pullRequestDesk(name, found);

    const { code, out, err } = await throughProgram(
      desk,
      "--record",
      'process.kill(process.pid, "SIGKILL");',
    );

    expect(code).toBe(1);
    expect(out).toContain(DIVISION.problem);
    const { file } = recordNamedIn({ code, out, err });
    expect(err).not.toContain("The review did not happen");
    expect(err).toContain(
      `Without another review: vizzori review publish --pull-request ${desk.host.link} --record "${file}"\n`,
    );
    expect(desk.messages()).toEqual([]);
  });
});

/**
 * Runs the command with a program of its own for the steps. It does this in place of the step that
 * is called with such an option, and is our program for the others.
 */
async function throughProgram(
  desk: PullRequestDesk,
  option: string,
  instead: string,
): Promise<Ended> {
  const program = join(desk.folder, "program.mjs");
  writeFileSync(
    program,
    `if (process.argv.some((one) => one.startsWith("${option}"))) { ${instead} }
else await import("${CLI.href}");`,
  );
  let told = "";
  const {
    code,
    out = "",
    err = "",
  } = await answerTo(["review", "--pull-request", desk.host.link], {
    folder: desk.folder,
    environment: { PATH: process.env["PATH"], ...desk.environment },
    home: desk.folder,
    cancel: new AbortController().signal,
    tell: (text) => (told += text),
    onPause: () => undefined,
    program,
    handOn: () => undefined,
  });
  return { code, out, err: told + err };
}

/** Somebody pushes after the host named the head and before git fetched it, so many times. */
function pushesMeanwhile(desk: PullRequestDesk, times: number): void {
  let left = times;
  desk.host.trouble = ({ token, path }, carryOut) => {
    if (token !== READ_TOKEN || !path.endsWith("/12") || left-- <= 0)
      return undefined;
    const before = carryOut();
    desk.push({ "src/more.ts": `export const more = ${left};\n` });
    return before;
  };
}

describe.each(HOSTS)("%s: a push while the code is fetched", (name) => {
  test("ARCH-PUBLISH-CHECKS: the new head is reviewed, and its message is written", async () => {
    const desk = await pullRequestDesk(name, found);
    pushesMeanwhile(desk, 1);

    const { code } = await desk.review();

    expect(code).toBe(0);
    expect(desk.run.requests()).toHaveLength(2);
    expect(desk.message()).toContain(`commit \`${desk.host.state.head}\``);
  });

  test("REVIEW-BUDGET: with a push each time, nothing is paid for that nobody could publish", async () => {
    const desk = await pullRequestDesk(name, found);
    pushesMeanwhile(desk, 9);

    const { code, err } = await desk.review();

    expect(code).toBe(1);
    expect(err).toContain("its head changed while it was read");
    saysThatItsHeadIsNotThere(desk);
  });

  test("REVIEW-FAIL-LOUD: a head that never comes ends the review, and the pull request hears it", async () => {
    const desk = await afterNoFindings(name);
    const missing = "1".repeat(40);
    desk.host.state.head = missing;

    const { code, err } = await desk.review();

    expect(code).toBe(1);
    expect(err).toContain("its head changed while it was read");
    expect(desk.run.requests()).toHaveLength(1);
    expect(desk.message()).toContain(`commit \`${missing}\``);
    expect(desk.message()).not.toMatch(/no findings/i);
    expect(desk.message()).toContain("the review did not happen.");
  });

  test("ARCH-PUBLISH-CHECKS: a host whose git learns of a push some seconds later is waited for", async () => {
    const desk = await pullRequestDesk(name, found);
    const { repository, host } = desk;
    const before = host.state.head;
    const { headRef } = DIALECTS[name];
    const after = desk.push({ "src/more.ts": "export const more = 1;\n" });
    repository.git("update-ref", headRef, before);
    const readAt: number[] = [];
    host.trouble = ({ token, path }) => {
      if (token !== READ_TOKEN || !path.endsWith("/12")) return undefined;
      readAt.push(performance.now());
      // Git has it only when the pull request is read for the last time.
      if (readAt.length === 3) repository.git("update-ref", headRef, after);
      return undefined;
    };

    // A twentieth of the pauses: 150 and 450 milliseconds.
    const { code } = await start(["review", "--pull-request", host.link], {
      folder: desk.folder,
      environment: { ...desk.environment, VIZZORI_PAUSE_PERCENT: "5" },
    }).ended;

    expect(code).toBe(0);
    const [first = 0, second = 0, third = 0] = readAt;
    expect(second - first).toBeGreaterThanOrEqual(150);
    expect(third - second).toBeGreaterThanOrEqual(450);
    expect(desk.run.requests()).toHaveLength(2);
    expect(desk.message()).toContain(`commit \`${after}\``);
  });
});

const links: readonly (readonly [string, string, RegExp])[] = [
  // The tokens are for one host, and a link can come from anybody.
  [
    "on another host",
    "https://github.com.example.com/shop/till/pull/12",
    /is not on http/,
  ],
  ["to an issue", "$URL/shop/till/issues/12", /is no pull request/],
];
test.each(links)("a link %s is not followed", async (_name, link, why) => {
  const desk = await pullRequestDesk("GitHub", found);
  const url = link.replace("$URL", desk.host.url);

  const { code, err } = await start(["review", "--pull-request", url], desk)
    .ended;

  expect(code).toBe(1);
  expect(err).toMatch(why);
  expect(desk.host.asked()).toEqual([]);
  nothingBegan(desk);
});

test.each([
  ["a branch as well", ["--head", "my-branch"]],
  ["no link", ["--pull-request", ""]],
])("a pull request with %s is not understood", async (_name, more) => {
  const desk = await pullRequestDesk("GitHub", found);

  const { code, err } = await desk.review(...more);

  expect(code).toBe(2);
  expect(err).toContain("--pull-request");
  nothingBegan(desk);
});
