import { readOwnPauses } from "../pause/own.ts";
import { readFetchLimit } from "../git/remote/outside.ts";
import { gitProblem } from "../git/version/version.ts";
import {
  gitOf,
  misunderstood,
  type Answer,
  type Surroundings,
} from "./answer.ts";
import { cleanUp } from "./clean/clean.ts";
import { readOptions, USAGE, type Options } from "./options.ts";
import { checkAccess, publish } from "./pull-request/publish.ts";
import { reviewWithoutMessage } from "./pull-request/review.ts";
import { reviewPullRequest } from "./pull-request/start.ts";
import { replaySet } from "./replay/replay-set.ts";
import { reviewBranch } from "./review/branch.ts";
import { didNotHappen } from "./review/conduct.ts";
import { explainSettings } from "./review/settings.ts";

export async function answerTo(
  args: readonly string[],
  surroundings: Surroundings,
): Promise<Answer> {
  const read = readOptions(args);
  if (read.kind === "help") return { code: 0, out: USAGE };
  if (read.kind === "wrong") return misunderstood(read.problem, USAGE);
  const { folder, cancel, environment } = surroundings;
  for (const one of [readFetchLimit(environment), readOwnPauses(environment)])
    if (!one.ok) return cannot(read.kind, one.problem);
  const program = gitOf(surroundings);
  // An old one fails in the middle, and what it says misleads.
  const problem = needsGit(read)
    ? await gitProblem({ folder, program }, cancel)
    : undefined;
  if (problem !== undefined) return cannot(read.kind, problem);
  switch (read.kind) {
    case "review":
      return reviewBranch(read.branches, read.options, surroundings);
    case "review of a pull request":
      return read.message
        ? reviewPullRequest(read.link, read.options, surroundings)
        : reviewWithoutMessage(read.link, read.options, surroundings);
    case "publish":
      return publish(read.link, read.source, surroundings);
    case "check":
      return checkAccess(read.link, surroundings);
    case "explain":
      return explainSettings(read.base, surroundings);
    case "clean":
      return cleanUp(read.days, surroundings);
    case "replay":
      return replaySet(read.options, surroundings);
  }
}

/** That git does not work may be the reason why there was no review, and the message has to say it. */
const needsGit = (read: Options): boolean =>
  read.kind !== "check" &&
  !(read.kind === "publish" && read.source.kind === "reason");

function cannot(kind: Options["kind"], problem: string): Answer {
  return kind === "review" || kind === "review of a pull request"
    ? didNotHappen(problem)
    : { code: 1, err: `${problem}\n` };
}
