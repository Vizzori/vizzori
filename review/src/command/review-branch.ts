import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import {
  findCommit,
  findRepository,
  type Repository,
} from "../git/snapshot.ts";
import { takePlace } from "../record/store.ts";
import { readDefinition } from "../reviewer/definition.ts";
import { runReview, type ReviewOrder } from "../think/runner.ts";
import {
  connectionOf,
  gitOf,
  messageOf,
  misunderstood,
  type Answer,
  type Surroundings,
} from "./answer.ts";
import { USAGE, type ReviewOptions } from "./options.ts";
import { duration, noReview, reportOf } from "./report.ts";

const didNotHappen = (reason: string): Answer => ({
  code: 1,
  err: `${noReview(reason)}\n`,
});

/** `vizzori review`: one branch, or any two commits, of the repository in this folder. */
export async function reviewBranch(
  options: ReviewOptions,
  surroundings: Surroundings,
): Promise<Answer> {
  try {
    return await review(options, surroundings);
  } catch (error) {
    return didNotHappen(messageOf(error));
  }
}

/** Whatever can be missing is looked for first, before a request costs something. */
async function review(
  options: ReviewOptions,
  surroundings: Surroundings,
): Promise<Answer> {
  const { folder, environment, home, cancel, tell } = surroundings;
  const reviewer = await readDefinition("bugs");
  if (!reviewer.ok)
    return didNotHappen(`the reviewer cannot be read: ${reviewer.problem}`);
  const { definition } = reviewer;
  const { limits } = definition;
  if ((options.timeLimitMs ?? 0) > limits.timeMs)
    return misunderstood(
      `--time-limit can only lower the limit: at most ${limits.timeMs / 1_000} seconds`,
      USAGE,
    );
  const model = connectionOf(surroundings);
  if (!model.ok) return didNotHappen(model.problem);

  const program = gitOf(surroundings);
  const repository = await findRepository({ folder, program }, cancel);
  if (repository === undefined)
    return didNotHappen(`${folder} is not in a git repository.`);
  const sides = await findSides(repository, options, cancel);
  if (!sides.ok) return didNotHappen(sides.problem);

  const taken = await takePlace(
    options.record === undefined
      ? join(recordsFolder(environment, home), nameForRecord())
      : resolve(folder, options.record),
  );
  if (!taken.ok)
    return didNotHappen(`its record cannot be stored.\n${taken.problem}`);

  const { head, base } = sides;
  const { timeLimitMs } = options;
  tell(
    `${definition.id} reviews with ${definition.model}, for at most ${duration(timeLimitMs ?? limits.timeMs)}. Ctrl+C stops it.\n`,
  );
  const end = await runReview(
    model.connection,
    { head, base, definition, timeLimitMs },
    taken.place,
    cancel,
  );
  if (!end.ok)
    return didNotHappen(`its record cannot be stored.\n${end.problem}`);
  const { happened, text } = reportOf(end.record);
  const said = `${text}\nRecord: ${taken.place.file}\n`;
  return happened ? { code: 0, out: said } : { code: 1, err: said };
}

async function findSides(
  repository: Repository,
  names: { readonly base: string; readonly head: string },
  signal: AbortSignal,
): Promise<
  | ({ readonly ok: true } & Pick<ReviewOrder, "head" | "base">)
  | { readonly ok: false; readonly problem: string }
> {
  const [base, head] = await Promise.all([
    findCommit(repository, names.base, signal),
    findCommit(repository, names.head, signal),
  ]);
  const missing = (name: string) => ({
    ok: false as const,
    problem: `there is no branch or commit ${name} in this repository.`,
  });
  if (base === undefined) return missing(names.base);
  if (head === undefined) return missing(names.head);
  return { ok: true, base, head: { ...repository, commit: head } };
}

/** Outside the repository: a review leaves nothing in it. */
function recordsFolder(
  environment: Surroundings["environment"],
  home: string,
): string {
  const state = environment["XDG_STATE_HOME"] || join(home, ".local", "state");
  return join(state, "vizzori", "runs");
}

function nameForRecord(): string {
  const now = new Date().toISOString().replace(/[:.]/g, "-");
  return `${now}-${randomUUID().slice(0, 8)}.json`;
}
