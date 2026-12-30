import { expect, test } from "vitest";
import { HOSTS } from "../host/dialects.ts";
import { STRANGER } from "../host/fake-host.ts";
import { pullRequestDesk } from "../host/pull-request-desk.ts";
import { branchOf, DIVISION, findings, verdict } from "./command.ts";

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
