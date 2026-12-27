import { misunderstood, type Answer, type Surroundings } from "./answer.ts";
import { readOptions, USAGE } from "./options.ts";
import { checkAccess, publish } from "./pull-request/publish.ts";
import { reviewWithoutMessage } from "./pull-request/review.ts";
import { reviewPullRequest } from "./pull-request/start.ts";
import { replaySet } from "./replay/replay-set.ts";
import { reviewBranch } from "./review/branch.ts";
import { explainSettings } from "./review/settings.ts";

export function answerTo(
  args: readonly string[],
  surroundings: Surroundings,
): Promise<Answer> {
  const read = readOptions(args);
  switch (read.kind) {
    case "help":
      return Promise.resolve({ code: 0, out: USAGE });
    case "wrong":
      return Promise.resolve(misunderstood(read.problem, USAGE));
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
    case "replay":
      return replaySet(read.options, surroundings);
  }
}
