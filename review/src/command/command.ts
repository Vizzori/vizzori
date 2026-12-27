import { misunderstood, type Answer, type Surroundings } from "./answer.ts";
import { readOptions, USAGE } from "./options.ts";
import { replaySet } from "./replay/replay-set.ts";
import { reviewBranch } from "./review-branch.ts";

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
      return reviewBranch(read.options, surroundings);
    case "replay":
      return replaySet(read.options, surroundings);
  }
}
