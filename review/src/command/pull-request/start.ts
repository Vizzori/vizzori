import type { Environment } from "../../access/access.ts";
import { readHostAccess } from "../../host/address.ts";
import { runStage, type StageEnd } from "../../stage/stage.ts";
import type { Answer, Surroundings } from "../answer.ts";
import type { ReviewOptions } from "../options.ts";
import {
  didNotHappen,
  orWhyNot,
  readTools,
  SERVICE_SETTINGS,
} from "../review/conduct.ts";
import { MESSAGE_SOURCE, optionsFor } from "./message-source.ts";

/** What a step gets from the environment. Everything else stays with the process that starts it. */
const FOR_EVERY_STEP = [
  "PATH",
  "HOME",
  "TMPDIR",
  "XDG_STATE_HOME",
  // How Node.js reaches the outside in a company.
  "NODE_EXTRA_CA_CERTS",
  "NODE_USE_ENV_PROXY",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "VIZZORI_HOST_URL",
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
  gets: ["VIZZORI_HOST_WRITE_TOKEN"],
  timeLimitMs: 30 * 60_000,
};

/**
 * `vizzori review --pull-request`: a review, and the message about it. This process was given all
 * the keys, so it reads no text of a stranger and talks to nobody. It starts one process that reads
 * and asks the model, and another one that writes, each with its own keys.
 */
export function reviewPullRequest(
  link: string,
  { record, reviewer, timeLimitMs }: ReviewOptions,
  surroundings: Surroundings,
): Promise<Answer> {
  const { environment, cancel, tell } = surroundings;
  const run = (
    { gets, timeLimitMs: limit }: Step,
    args: readonly string[],
    hear: (text: string) => void,
  ): Promise<StageEnd> =>
    runStage(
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
  const target = `--pull-request=${link}`;
  return orWhyNot(async () => {
    // Whatever is missing is said now, and not by the step that needs it, after others have run.
    const ready = await readTools(surroundings);
    if (!ready.ok) return ready.answer;
    for (const right of ["read", "write"] as const) {
      const host = readHostAccess(environment, link, right);
      if (!host.ok) return didNotHappen(host.problem);
    }

    const access = await run(PUBLISHES, ["publish", target, "--check"], quiet);
    if (access.code !== 0)
      return didNotHappen(`the message cannot be written: ${access.err}`);
    const reviewed = await run(
      REVIEWS,
      [
        target,
        "--no-message",
        ...(record === undefined ? [] : [`--record=${record}`]),
        ...(reviewer === undefined ? [] : [`--reviewer=${reviewer}`]),
        ...(timeLimitMs === undefined
          ? []
          : [`--time-limit=${timeLimitMs / 1_000}`]),
      ],
      tell,
    );
    const code = codeOf(reviewed);
    const { out, handedOn } = reviewed;
    // Whoever stopped it knows, and what the message says about the commit before is still true.
    if (cancel.aborted || !MESSAGE_SOURCE.holds(handedOn)) return { code, out };
    const published = await run(
      PUBLISHES,
      ["publish", target, ...optionsFor(handedOn)],
      tell,
    );
    // Only a review that happened says something to a program that reads our output.
    return code === 0
      ? { code: codeOf(published), out: out + published.out }
      : { code, err: published.out };
  }, surroundings);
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
