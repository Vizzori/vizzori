import { expect, test } from "vitest";
import { readOwnPauses } from "../../src/pause/own.ts";
import { pullRequestDesk } from "../host/pull-request-desk.ts";
import { start } from "./command.ts";

test("without a word from anybody the pauses are long enough for a host that is some seconds behind", () => {
  expect(readOwnPauses({})).toEqual({
    ok: true,
    value: {
      noAnswer: [1_000, 3_000],
      gitBehind: [3_000, 9_000],
      listBehind: [1_000, 3_000],
      model: 3_000,
    },
  });
  expect(readOwnPauses({ VIZZORI_PAUSE_PERCENT: "200" })).toMatchObject({
    value: { gitBehind: [6_000, 18_000], model: 6_000 },
  });
});

test.each(["0", "soon", "1001"])(
  "a share of %s for the pauses is refused before anything is asked",
  async (percent) => {
    const desk = await pullRequestDesk("GitHub", []);

    const { code, err } = await start(
      ["review", "--pull-request", desk.host.link],
      {
        folder: desk.folder,
        environment: { ...desk.environment, VIZZORI_PAUSE_PERCENT: percent },
      },
    ).ended;

    expect(code).toBe(1);
    expect(err).toContain("VIZZORI_PAUSE_PERCENT must be");
    expect(desk.host.asked()).toEqual([]);
  },
);
