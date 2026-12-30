import { expect, test } from "vitest";
import { HOSTS, type HostName } from "../host/dialects.ts";
import { VIZZORI } from "../host/fake-host.ts";
import {
  pullRequestDesk,
  type PullRequestDesk,
} from "../host/pull-request-desk.ts";
import { DIVISION, findings, start, verdict, type Ended } from "./command.ts";

const found = [findings(DIVISION), verdict("confirmed")];

const check = (desk: PullRequestDesk): Promise<Ended> =>
  start(["review", "publish", "--check", "--pull-request", desk.host.link], {
    folder: desk.folder,
    environment: desk.environment,
  }).ended;

const review = (desk: PullRequestDesk, more: object): Promise<Ended> =>
  start(["review", "--pull-request", desk.host.link], {
    folder: desk.folder,
    environment: { ...desk.environment, ...more },
  }).ended;

test.each(HOSTS)(
  "ARCH-KEYS-SPLIT: with an account and a key for the record, a new token every hour is no trouble, on %s",
  async (name) => {
    const desk = await pullRequestDesk(name, [...found, ...found]);
    const { state } = desk.host;
    state.tokenOfNobody = true;
    const app = {
      VIZZORI_HOST_ACCOUNT_ID: String(VIZZORI),
      VIZZORI_RECORD_KEY: "a-key-only-for-the-record",
    };
    expect((await review(desk, {})).code).toBe(1);
    expect(desk.run.requests()).toEqual([]);

    expect((await review(desk, app)).code).toBe(0);
    state.writeToken = "the-token-of-the-next-hour";
    const next = { ...app, VIZZORI_HOST_WRITE_TOKEN: state.writeToken };
    expect((await review(desk, next)).code).toBe(0);

    expect(desk.messages()).toHaveLength(1);
    expect(desk.message()).toContain(", found again");
    expect(desk.message()).not.toContain("is not known");
  },
);

test("ARCH-KEYS-SPLIT: a record from before there was a key for it is still read", async () => {
  const desk = await pullRequestDesk("GitHub", [...found, ...found]);
  await desk.review();

  await review(desk, { VIZZORI_RECORD_KEY: "a-new-key" });

  expect(desk.message()).toContain(", found again");
});

test("REVIEW-FAIL-LOUD: the number of the wrong account is said, before there are ten messages", async () => {
  const desk = await pullRequestDesk("GitHub", found);

  const { code, err } = await review(desk, { VIZZORI_HOST_ACCOUNT_ID: "99" });

  expect(code).toBe(1);
  expect(err).toContain("by another account than VIZZORI_HOST_ACCOUNT_ID");
});

test("a number that is none is refused before anything is asked", async () => {
  const desk = await pullRequestDesk("GitHub", []);

  const { code, err } = await review(desk, { VIZZORI_HOST_ACCOUNT_ID: "me" });

  expect(code).toBe(1);
  expect(err).toContain("VIZZORI_HOST_ACCOUNT_ID must be");
  expect(desk.host.asked()).toEqual([]);
});

const enough = { GitHub: "public_repo", GitLab: "api" } as const;
const tooFew = { GitHub: "read:user", GitLab: "read_api" } as const;
const tooMuch = { GitHub: "admin:org", GitLab: "sudo" } as const;

test.each(HOSTS)(
  "REVIEW-FAIL-LOUD: a token that can write no message is refused before a model is paid, on %s",
  async (name: HostName) => {
    const desk = await pullRequestDesk(name, []);
    desk.host.state.scopes = [tooFew[name]];

    const { code, err } = await desk.review();

    expect(code).toBe(1);
    expect(err).toContain("the message cannot be written: the token ");
    expect(desk.run.requests()).toEqual([]);

    Object.assign(desk.host.state, { scopes: undefined, archived: true });
    const archived = await check(desk);
    expect(archived.code).toBe(1);
    expect(archived.err).toMatch(/^the (repository|project) is archived\.$/m);
    expect(desk.messages()).toEqual([]);
  },
);

test.each(HOSTS)(
  "REVIEW-FAIL-LOUD: when the host does not answer what a token may do, it is asked again, on %s",
  async (name: HostName) => {
    const desk = await pullRequestDesk(name, []);
    desk.host.state.scopes = [tooFew[name]];
    const isAboutRights = (path: string): boolean =>
      path.endsWith("/self") ||
      /\/(shop\/till|group%2Fshop%2Ftill)$/.test(path);
    const failed = new Set<string>();
    desk.host.trouble = ({ path }) => {
      if (!isAboutRights(path) || failed.has(path)) return undefined;
      failed.add(path);
      return { status: 502, body: "Bad gateway" };
    };

    const hiccup = await check(desk);

    expect(failed.size).toBeGreaterThan(0);
    expect(hiccup.code).toBe(1);
    expect(hiccup.err).toMatch(/^the token /);

    // One that never answers may as well not take the message.
    desk.host.trouble = ({ path }) =>
      isAboutRights(path) ? { status: 502, body: "Bad gateway" } : undefined;
    const down = await check(desk);
    expect(down.code).toBe(1);
    expect(down.err).toContain("the code host did not answer");
  },
);

test("REVIEW-FAIL-LOUD: a host that lists a new message some seconds later is no wrong account", async () => {
  const desk = await pullRequestDesk("GitHub", found);
  let looks: number | undefined;
  desk.host.trouble = ({ method, path }) => {
    if (method === "POST") looks = 0;
    if (looks === undefined || !/comments\?/.test(path)) return undefined;
    looks += 1;
    // The last look finds it.
    return looks < 3 ? { status: 200, body: [] } : undefined;
  };

  const { code, err } = await review(desk, {
    VIZZORI_HOST_ACCOUNT_ID: String(VIZZORI),
  });

  expect(err).not.toContain("another account");
  expect(code).toBe(0);
  expect(desk.messages()).toHaveLength(1);
});

test.each(HOSTS)(
  "ARCH-KEYS-SPLIT: --check says what a token may do besides, and when the host does not say, on %s",
  async (name: HostName) => {
    const desk = await pullRequestDesk(name, []);
    desk.host.state.scopes = [enough[name], tooMuch[name]];

    const much = await check(desk);

    expect(much.code).toBe(0);
    expect(much.err).toContain("The token may do more than a message needs: ");
    expect(much.err).toContain(tooMuch[name]);

    desk.host.state.scopes = undefined;
    const unknown = await check(desk);
    expect(unknown.code).toBe(0);
    expect(unknown.err).toContain("the code host does not say");
    expect(desk.host.asked().every(({ method }) => method === "GET")).toBe(
      true,
    );
  },
);
