import { expect, test } from "vitest";
import { HOSTS } from "../host/dialects.ts";
import { STRANGER } from "../host/fake-host.ts";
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
import { outsideOf } from "./message.ts";

const YES = verdict("confirmed");
const about = (line: number, severity = "high"): object => ({
  ...DIVISION,
  path: "a.ts",
  from_line: line,
  to_line: line,
  severity,
});
const file = { "a.ts": "one();\ntwo();\nthree();\nfour();\nfive();\n" };

test.each(HOSTS)(
  "REVIEW-INCREMENTAL: only a new and serious finding gets a comment of its own, on %s",
  async (name) => {
    const desk = await pullRequestDesk(
      name,
      [
        ...[findings(about(1)), YES],
        ...[findings(about(1)), YES],
        ...[findings(about(1), about(2, "low")), YES, YES],
        ...[findings(about(3, "medium")), YES],
        ...[findings(about(4)), YES],
        ...[findings(about(5), about(4)), YES, YES],
      ],
      branchOf({}, file),
    );
    // The first message is news by itself. Then nothing is new, and then only something smaller.
    for (const _ of ["first", "same", "low", "medium"]) {
      expect((await desk.review()).code).toBe(0);
      expect(desk.messages()).toHaveLength(1);
    }
    let times = 0;
    desk.host.trouble = ({ method }, carryOut) => {
      if (method !== "POST" || times++ > 0) return undefined;
      carryOut();
      return "hang up";
    };

    const { code, out } = await desk.review();

    expect(code).toBe(0);
    // Once, although no answer came to the first attempt.
    const [, comment = "", ...others] = desk.messages();
    expect(others).toEqual([]);
    const [, link = ""] = /^Message: (\S+)$/m.exec(out) ?? [];
    expect(comment).toMatch(/^[^\n]*\n<!-- vizzori: news \w+ -->$/);
    expect(comment).toContain(
      `**vizzori:** a new finding of high severity, [in the message](${link}).`,
    );

    // The next one takes its place, although the host was slow to say that the old one is gone.
    times = 0;
    desk.host.trouble = ({ method }, carryOut) => {
      if (method !== "DELETE" || times++ > 0) return undefined;
      carryOut();
      return "hang up";
    };
    expect((await desk.review()).code).toBe(0);
    const [message, next, ...more] = desk.messages();
    expect(more).toEqual([]);
    expect(message).toBe(desk.message());
    expect(next).toContain("a new finding of high severity");
    expect(next).not.toBe(comment);
  },
);

test.each(HOSTS)(
  "REVIEW-MESSAGE: whoever waits for a review hears that it is done, on %s",
  async (name) => {
    const desk = await pullRequestDesk(name, [findings(), findings()]);
    const { state } = desk.host;
    state.comments.push({
      id: 7,
      author: STRANGER,
      body: "<!-- vizzori: news 0123456789abcdef -->",
    });
    state.labels = ["vizzori-skip"];
    for (const _ of ["skipped", "and again"]) {
      expect((await desk.review()).code).toBe(0);
      expect(desk.messages()).toHaveLength(1);
    }
    state.labels = [];

    const { out } = await desk.review();

    const [, link = ""] = /^Message: (\S+)$/m.exec(out) ?? [];
    const [, comment, ...others] = desk.messages();
    expect(others).toEqual([]);
    expect(comment).toContain(
      `**vizzori:** the review is done, [see the message](${link}).`,
    );
    // A result in place of a result is nothing to tell. And a stranger's comment is not ours to delete.
    await desk.review();
    expect(desk.messages()[1]).toBe(comment);
    expect(state.comments).toHaveLength(3);
  },
);

test("REVIEW-MESSAGE: a serious finding in a review that people waited for gets one comment, not two", async () => {
  const desk = await pullRequestDesk(
    "GitHub",
    [findings(about(1)), YES],
    branchOf({}, file),
  );
  desk.host.state.labels = ["vizzori-skip"];
  await desk.review();
  desk.host.state.labels = [];

  await desk.review();

  const [, comment, ...others] = desk.messages();
  expect(others).toEqual([]);
  expect(comment).toContain("a new finding of high severity");
});

test("REVIEW-MESSAGE: when the old comment cannot be deleted, whoever runs vizzori hears it", async () => {
  const desk = await pullRequestDesk(
    "GitHub",
    [1, 2, 3].flatMap((line) => [findings(about(line)), YES]),
    branchOf({}, file),
  );
  await desk.review();
  await desk.review();
  desk.host.trouble = ({ method }) =>
    method === "DELETE" ? { status: 403 } : undefined;

  const { code, out, err } = await desk.review();

  expect(code).toBe(1);
  expect(out).toContain("Message: ");
  expect(err).toContain("leads to the message is not as it should be");
});

test("REVIEW-INCREMENTAL: a message whose record is lost tells nobody that all is new", async () => {
  const desk = await pullRequestDesk(
    "GitHub",
    [findings(about(1)), YES, findings(about(1)), YES],
    branchOf({}, file),
  );
  await desk.review();
  const [comment] = desk.host.state.comments;
  if (comment === undefined) throw new Error("there is no message");
  comment.body = "<!-- vizzori: review -->";

  await desk.review();

  expect(desk.message()).toContain("is not known");
  expect(desk.messages()).toHaveLength(1);
});

/** One of the two steps alone. */
const begin = (desk: PullRequestDesk, ...args: string[]): Promise<Ended> =>
  start(["review", ...args, "--pull-request", desk.host.link], {
    folder: desk.folder,
    environment: desk.environment,
  }).ended;

const recorded = async (desk: PullRequestDesk): Promise<string> =>
  recordNamedIn(await begin(desk, "--no-message")).file;

const newsIn = (desk: PullRequestDesk): readonly string[] =>
  desk.messages().filter((body) => body.includes("<!-- vizzori: news "));

test.each(HOSTS)(
  "REVIEW-MESSAGE: of a serious finding of two reviews at once somebody is told, whichever writes last, on %s",
  async (name) => {
    const desk = await pullRequestDesk(
      name,
      [findings(), findings(about(1)), YES, findings(about(1)), YES],
      branchOf({}, file),
    );
    await desk.review();
    const older = await recorded(desk);
    const newer = await recorded(desk);
    // The newer one writes when the older one has written, and has not looked again.
    desk.host.trouble = async ({ method }, carryOut) => {
      if (method === "GET") return undefined;
      desk.host.trouble = () => undefined;
      const answer = carryOut();
      expect((await begin(desk, "publish", "--record", newer)).code).toBe(0);
      return answer;
    };

    const { code, err } = await begin(desk, "publish", "--record", older);

    expect(code).toBe(1);
    expect(err).toContain("a review that began later");
    expect(newsIn(desk)).toEqual([
      expect.stringContaining("a new finding of high severity"),
    ]);
  },
);

test.each(HOSTS)(
  "REVIEW-MESSAGE: what could not be told is told by the next message, once, on %s",
  async (name) => {
    const desk = await pullRequestDesk(
      name,
      [findings(), ...[1, 2, 3].flatMap(() => [findings(about(1)), YES])],
      branchOf({}, file),
    );
    await desk.review();
    const fails = (): void => {
      desk.host.trouble = ({ method }) =>
        method === "POST" ? { status: 403 } : undefined;
    };
    fails();
    const failed = await desk.review();
    expect(failed.code).toBe(1);
    const { file: record } = recordNamedIn(failed);
    expect(newsIn(desk)).toEqual([]);

    // Another review that fails to tell it, and one that does.
    expect((await desk.review()).code).toBe(1);
    desk.host.trouble = () => undefined;
    expect((await desk.review()).code).toBe(0);
    const told = newsIn(desk);
    expect(told).toEqual([
      expect.stringContaining("a new finding of high severity"),
    ]);

    // The first one is old by now.
    expect((await begin(desk, "publish", "--record", record)).code).toBe(1);
    expect(newsIn(desk)).toEqual(told);
  },
);

test.each(HOSTS)(
  "REVIEW-INCREMENTAL: a record that is published again says the same, and tells what it could not tell before, on %s",
  async (name) => {
    const desk = await pullRequestDesk(
      name,
      [
        ...[findings(about(1, "low")), YES],
        ...[findings(about(1, "low"), about(2)), YES, YES],
      ],
      branchOf({}, file),
    );
    await desk.review();
    desk.host.trouble = ({ method }) =>
      method === "POST" ? { status: 403 } : undefined;
    const { file: record } = recordNamedIn(await desk.review());
    desk.host.trouble = () => undefined;
    const message = desk.message();
    expect(message).toContain("**vizzori: 1 new finding.**");

    for (const _ of ["told now", "and not once more"]) {
      const { code } = await begin(desk, "publish", "--record", record);

      expect(code).toBe(0);
      expect(outsideOf(desk.message()).split("<!--")[0]).toBe(
        outsideOf(message).split("<!--")[0],
      );
      expect(newsIn(desk)).toHaveLength(1);
    }
  },
);

test("REVIEW-MESSAGE: that a review is done is told later when it could not be told at once", async () => {
  const desk = await pullRequestDesk("GitHub", [findings(), findings()]);
  desk.host.state.labels = ["vizzori-skip"];
  await desk.review();
  desk.host.state.labels = [];
  desk.host.trouble = ({ method }) =>
    method === "POST" ? { status: 403 } : undefined;
  expect((await desk.review()).code).toBe(1);
  desk.host.trouble = () => undefined;

  expect((await desk.review()).code).toBe(0);

  expect(newsIn(desk)).toEqual([expect.stringContaining("the review is done")]);
});
