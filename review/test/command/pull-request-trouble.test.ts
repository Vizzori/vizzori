import { describe, expect, test } from "vitest";
import { HOSTS } from "../host/dialects.ts";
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
import { DIVISION, findings, start, verdict } from "./command.ts";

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
      "its head is gone",
      ({ host }) => (host.state.head = "1".repeat(40)),
      /its head changed while it was read/,
    ],
    [
      "its base is gone",
      ({ host }) => (host.state.baseBranch = "gone"),
      /its code cannot be fetched/,
    ],
    [
      "git is sent elsewhere, and the key would go along",
      ({ host }) => (host.state.gitMoved = true),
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
    nothingBegan(desk);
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
