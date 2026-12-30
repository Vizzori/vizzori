import { expect, test } from "vitest";
import { HOSTS } from "../host/dialects.ts";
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
const file = { "a.ts": "one();\ntwo();\nthree();\n" };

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
      ],
      branchOf({}, file),
    );
    // The first message is news by itself. Then nothing is new, and then only something small.
    for (const _ of ["first", "same", "low"]) {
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
      `**vizzori:** a new finding of high or medium severity, [in the message](${link}).`,
    );
  },
);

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
