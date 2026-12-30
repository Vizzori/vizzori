import { ALLOW_HTTP, type Environment } from "../../access/access.ts";
import { readHostAccess, readWriteAccess } from "../../host/address.ts";
import { PAUSE_PERCENT } from "../../pause/own.ts";
import { runStage, StageKilled, type StageEnd } from "../../stage/stage.ts";
import { gitOf, type Answer, type Surroundings } from "../answer.ts";
import type { PullRequestOptions } from "../options.ts";
import { didNotHappen, orWhyNot, readTools } from "../review/conduct.ts";
import { SERVICE_SETTINGS } from "../review/service-file.ts";
import { noReview } from "../report.ts";
import {
  BEGAN,
  BROKE,
  MESSAGE_SOURCE,
  NO_SETTINGS,
  optionsFor,
  type MessageSource,
} from "./message-source.ts";

/** What a step gets from the environment. Everything else stays with the process that starts it. */
const FOR_EVERY_STEP = [
  "PATH",
  "HOME",
  "TMPDIR",
  "XDG_STATE_HOME",
  // How Node.js reaches the outside in a company.
  "NODE_EXTRA_CA_CERTS",
  "NODE_USE_SYSTEM_CA",
  "NODE_USE_ENV_PROXY",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "VIZZORI_HOST_URL",
  "VIZZORI_FETCH_MINUTES",
  PAUSE_PERCENT,
  ALLOW_HTTP,
  SERVICE_SETTINGS,
];

interface Step {
  readonly gets: readonly string[];
  /** Above every limit it has inside. It only ends a step that hangs. */
  readonly timeLimitMs: number;
}

const REVIEWS: Step = {
  gets: ["VIZZORI_HOST_READ_TOKEN", "VIZZORI_MODEL_URL", "VIZZORI_MODEL_TOKEN"],
  timeLimitMs: 90 * 60_000,
};
const PUBLISHES: Step = {
  gets: [
    "VIZZORI_HOST_WRITE_TOKEN",
    "VIZZORI_HOST_ACCOUNT_ID",
    "VIZZORI_RECORD_KEY",
  ],
  timeLimitMs: 30 * 60_000,
};

interface StepEnd extends StageEnd {
  readonly code: Answer["code"];
  /** By what, when it did not come to its own end. Then nobody has said so yet. */
  readonly killed: string | undefined;
}

/**
 * `vizzori review --pull-request`: a review, and the message about it. This process was given all
 * the keys, so it reads no text of a stranger and talks to nobody. It starts one process that reads
 * and asks the model, and another one that writes, each with its own keys.
 */
export function reviewPullRequest(
  link: string,
  { record, reviewer, timeLimitMs, asked }: PullRequestOptions,
  surroundings: Surroundings,
): Promise<Answer> {
  const { environment, cancel, tell } = surroundings;
  const run = async (
    { gets, timeLimitMs: limit }: Step,
    args: readonly string[],
    hear: (text: string) => void,
  ): Promise<StepEnd> => {
    try {
      const end = await runStage(
        {
          program: surroundings.program,
          args: ["review", ...args],
          folder: surroundings.folder,
          environment: only([...FOR_EVERY_STEP, ...gets], environment),
          timeLimitMs: limit,
          tell: hear,
          onPause: surroundings.onPause,
        },
        cancel,
      );
      // A step says why it could not do its work. On Windows one that was killed only has a code.
      const killed =
        end.code !== 0 && end.err === "" && !cancel.aborted
          ? "a step was killed."
          : undefined;
      return { ...end, code: codeOf(end), killed };
    } catch (error) {
      if (cancel.aborted || !(error instanceof StageKilled)) throw error;
      const { message: killed, handedOn } = error;
      return { code: 1, out: "", err: "", handedOn, killed: `${killed}.` };
    }
  };
  const target = `--pull-request=${link}`;
  return orWhyNot(async () => {
    // Whatever is missing is said now, and not by the step that needs it, after others have run.
    const ready = await readTools(surroundings);
    if (!ready.ok) return ready.answer;
    for (const host of [
      readHostAccess(environment, link, "read"),
      readWriteAccess(environment, link),
    ])
      if (!host.ok) return didNotHappen(host.problem);

    const access = await run(PUBLISHES, ["publish", target, "--check"], quiet);
    if (access.code !== 0)
      return didNotHappen(
        `the message cannot be written: ${access.killed ?? access.err}`,
      );
    // It may wait for another fetch, and then fetch itself.
    const fetches = 2 * gitOf(surroundings).outside.fetchLimitMs;
    const reviewed = await run(
      { ...REVIEWS, timeLimitMs: REVIEWS.timeLimitMs + fetches },
      [
        target,
        "--no-message",
        ...(asked ? [] : ["--unasked"]),
        ...(record === undefined ? [] : [`--record=${record}`]),
        ...(reviewer === undefined ? [] : [`--reviewer=${reviewer}`]),
        ...(timeLimitMs === undefined
          ? []
          : [`--time-limit=${timeLimitMs / 1_000}`]),
      ],
      tell,
    );
    const { code, out, killed } = reviewed;
    // What the step said itself was heard already.
    const why = killed === undefined ? "" : `${noReview(killed)}\n`;
    const source = sourceIn(reviewed.handedOn);
    // Whoever stopped it knows, and what the message says about the commit before is still true.
    if (cancel.aborted || source === undefined) return { code, out, err: why };
    const published = await run(
      PUBLISHES,
      ["publish", target, ...optionsFor(source)],
      tell,
    );
    const err = [
      why,
      ...(published.killed === undefined
        ? []
        : [`The message was not written: ${published.killed}\n`]),
      ...(published.out === "" && source.kind === "record"
        ? [
            `Without another review: vizzori review publish --pull-request ${link} --record "${source.file}"\n`,
          ]
        : []),
    ].join("");
    // Only a review that happened says something to a program that reads our output.
    return code === 0
      ? { code: published.code, out: out + published.out, err }
      : { code, err: published.out + err };
  }, surroundings);
}

/** What the message is made of. Nothing when it shall stay as it is. */
function sourceIn(handedOn: unknown): MessageSource | undefined {
  if (MESSAGE_SOURCE.holds(handedOn)) return handedOn;
  if (!BEGAN.holds(handedOn)) return undefined;
  // It ended without a word about the commit: it was killed, or it broke where nobody foresaw it.
  const { commit, beganAt } = handedOn;
  return {
    ...NO_SETTINGS,
    kind: "reason",
    commit,
    settings: undefined,
    reason: BROKE,
    beganAt,
  };
}

/** It hears nothing: the answer comes in our own words. */
const quiet = (): void => undefined;

function codeOf({ code }: StageEnd): Answer["code"] {
  return code === 0 || code === 2 ? code : 1;
}

function only(names: readonly string[], environment: Environment): Environment {
  return Object.fromEntries(
    names.flatMap((name) => {
      const value = environment[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );
}
