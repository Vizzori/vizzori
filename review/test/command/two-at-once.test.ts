import { expect, test } from "vitest";
import { HOSTS, type HostName } from "../host/dialects.ts";
import { READ_TOKEN, VIZZORI } from "../host/fake-host.ts";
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
import { listedIn } from "./message.ts";

const YES = verdict("confirmed");
const about = (line: number, problem: string): object => ({
  ...DIVISION,
  path: "a.ts",
  from_line: line,
  to_line: line,
  problem,
});

const begin = (desk: PullRequestDesk, ...args: string[]): Promise<Ended> =>
  start(["review", ...args, "--pull-request", desk.host.link], {
    folder: desk.folder,
    environment: desk.environment,
  }).ended;

/** Two reviews that happened, of which nobody was told, and the message each would write alone. */
async function twoReviews(name: HostName) {
  const desk = await pullRequestDesk(
    name,
    [findings(about(1, "Older.")), YES, findings(about(2, "Newer.")), YES],
    branchOf({}, { "a.ts": "one();\ntwo();\n" }),
  );
  const { comments } = desk.host.state;
  const review = async () => {
    const { file } = recordNamedIn(await begin(desk, "--no-message"));
    const publish = () => begin(desk, "publish", "--record", file);
    await publish();
    const [alone] = comments.splice(0);
    if (alone === undefined) throw new Error("it wrote nothing");
    return { publish, alone: alone.body };
  };
  const older = await review();
  const newer = await review();
  /** The other review writes in the moment before this one does. */
  const meanwhile = (body: string): void => {
    let done = false;
    desk.host.trouble = ({ method }) => {
      if (method === "GET" || done) return undefined;
      done = true;
      const [there] = comments;
      if (there === undefined) comments.push({ id: 1, author: VIZZORI, body });
      else there.body = body;
      return there === undefined ? undefined : { status: 502, body: "" };
    };
  };
  return { desk, older, newer, meanwhile };
}

const problemsIn = (message: string): readonly string[] =>
  listedIn(message).map(({ box }) => box.split("\n")[1] ?? "");

test.each(HOSTS)(
  "REVIEW-MESSAGE: two reviews at once leave one message, and nothing of either is lost, on %s",
  async (name) => {
    const { desk, older, newer, meanwhile } = await twoReviews(name);
    meanwhile(older.alone);

    const { code } = await newer.publish();

    expect(code).toBe(0);
    expect(problemsIn(desk.message())).toEqual(["Newer."]);
    expect(desk.message()).toContain("Not found again: 1");
    const [message, pointer = "", ...others] = desk.messages();
    expect(message).toBe(desk.message());
    // It is no second result: it leads to the only one.
    expect(pointer).toMatch(
      /^\*\*vizzori:\*\* two reviews ran at the same time\. .*\]\(http\S+1\)\.$/,
    );
    // The new finding is a serious one, and people know the message already.
    expect(others).toHaveLength(1);
  },
);

test.each(HOSTS)(
  "REVIEW-MESSAGE: an older result does not take the place of a newer one that came first, on %s",
  async (name) => {
    const { desk, older, newer, meanwhile } = await twoReviews(name);
    meanwhile(newer.alone);

    const first = await older.publish();

    expect(first.code).toBe(1);
    expect(first.err).toContain("a review that began later");
    expect(desk.message()).toBe(newer.alone);
  },
);

test.each(HOSTS)(
  "REVIEW-MESSAGE: a review that began before a label skipped a later one does not take its place, on %s",
  async (name) => {
    const desk = await pullRequestDesk(
      name,
      [findings(about(1, "Older.")), YES],
      branchOf({}, { "a.ts": "one();\ntwo();\n" }),
    );
    let later: Ended | undefined;
    // The older one has to wait before it has the code, and the later one is done meanwhile.
    desk.host.trouble = async ({ path, token }, carryOut) => {
      if (token !== READ_TOKEN || !path.endsWith("/12")) return undefined;
      desk.host.trouble = () => undefined;
      const answer = carryOut();
      desk.host.state.labels = ["vizzori-skip"];
      later = await desk.review();
      return answer;
    };

    const older = await desk.review();

    expect(later?.code).toBe(0);
    expect(older.code).toBe(1);
    expect(older.err).toContain("a review that began later");
    expect(desk.message()).toContain("has the label `vizzori-skip`");
    expect(desk.messages()).toHaveLength(1);
  },
);

test("REVIEW-MESSAGE: a message that changes between two attempts is looked at again", async () => {
  const { desk, older, newer, meanwhile } = await twoReviews("GitHub");
  await older.publish();
  meanwhile(newer.alone);

  const again = await older.publish();

  expect(again.code).toBe(1);
  expect(again.err).toContain("a review that began later");
  expect(desk.message()).toBe(newer.alone);
});
