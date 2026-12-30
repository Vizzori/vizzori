import { join, resolve } from "node:path";
import { compareRuns } from "../../replay/compare/compare.ts";
import { marksFileIn, readMarks } from "../../replay/compare/marks.ts";
import { runReplay } from "../../replay/replay.ts";
import { folderFor } from "../../replay/results.ts";
import { readSet } from "../../replay/set.ts";
import { releaseFor } from "../review/conduct.ts";
import { instructionsHash } from "../../think/runner.ts";
import {
  connectionOf,
  gitOf,
  messageOf,
  misunderstood,
  type Answer,
  type Surroundings,
} from "../answer.ts";
import { closeTheirFiles } from "./closed-there.ts";
import { USAGE, type ReplayOptions } from "../options.ts";
import { indent } from "../finding-text.ts";
import { count, dollars, shortReportOf } from "../report.ts";
import { summaryOf, whyIncomplete } from "./summary.ts";

const didNotBegin = (reason: string): Answer => ({
  code: 1,
  err: `The replay did not begin: ${indent(reason).trimStart()}\n`,
});

/** `vizzori review replay`: the reviewer of this release on old pull requests. */
export async function replaySet(
  options: ReplayOptions,
  surroundings: Surroundings,
): Promise<Answer> {
  try {
    return await replay(options, surroundings);
  } catch (error) {
    return didNotBegin(messageOf(error));
  }
}

async function replay(
  { set, runs, budget, reviewer: name }: ReplayOptions,
  surroundings: Surroundings,
): Promise<Answer> {
  const { cancel, tell } = surroundings;
  const released = await releaseFor(surroundings);
  if (!released.ok) return released.answer;
  const { reviewers, models } = released.release;
  const reviewer = reviewers.find(
    ({ definition: { id } }) => name === undefined || id === name,
  );
  if (reviewer === undefined)
    return misunderstood(
      `--reviewer needs one of these: ${reviewers.map((one) => one.definition.id).join(", ")}`,
      USAGE,
    );
  const { definition } = reviewer;
  const most = definition.limits.microDollars;
  if (budget < most)
    return misunderstood(
      `--budget has to be enough for one run: at least $${dollars(most, 2)}`,
      USAGE,
    );
  const model = connectionOf(surroundings, models);
  if (!model.ok) return didNotBegin(model.problem);

  const home = resolve(surroundings.folder, set);
  const read = await readSet(home, gitOf(surroundings), cancel);
  if (!read.ok) return didNotBegin(read.problems.join("\n"));
  const { pullRequests } = read;
  const folders = pullRequests.map(({ head }) => head.gitFolder);
  const checked = await releaseFor(surroundings, folders);
  if (!checked.ok) return checked.answer;
  const [first] = pullRequests;
  if (first === undefined) return didNotBegin("the set is empty");

  const ordered = await closeTheirFiles(
    pullRequests,
    { reviewer, release: released.release },
    cancel,
  );
  if (!ordered.ok) return didNotBegin(ordered.problems.join("\n"));

  const marksFile = marksFileIn(home);
  const marked = await readMarks(marksFile, pullRequests);
  if (!marked.ok) return didNotBegin(marked.problems.join("\n"));

  const folder = join(
    home,
    "results",
    folderFor(definition, instructionsHash(definition, first.head)),
  );
  tell(
    `${definition.id} reviews ${count(pullRequests.length, "old pull request")} with ${definition.model}, ${runs} times each, for at most $${dollars(budget, 2)}. Ctrl+C stops it.\n`,
  );
  const replayed = await runReplay(
    model.connection,
    { pullRequests: ordered.pullRequests, runs, budget, folder },
    cancel,
    (id, round, record) =>
      tell(`${id}, run ${round} of ${runs}: ${shortReportOf(record)}\n`),
  );
  const compared = await compareRuns(
    model.connection,
    {
      pullRequests: replayed.pullRequests,
      marks: marked.marks,
      marksFile,
      folder,
      budget: replayed.left,
      stop: replayed.stop,
    },
    cancel,
    (id, run) => tell(`${id}, run ${run}: comparing a finding\n`),
  );
  const out = `${summaryOf(replayed, compared, { runs, marksFile })}\nRecords: ${folder}\n`;
  const why = whyIncomplete(replayed, compared, { runs, budget });
  return why === undefined
    ? { code: 0, out }
    : { code: 1, out, err: `The replay is not complete: ${why}\n` };
}
