import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import type { GitProgram } from "../git/process.ts";
import {
  findCommit,
  findRepository,
  type Repository,
} from "../git/snapshot.ts";
import { readModelAddress } from "../model/address.ts";
import type { ModelConnection } from "../model/ask.ts";
import { takePlace } from "../record/store.ts";
import { readDefinition } from "../reviewer/definition.ts";
import { runReview, type ReviewOrder } from "../think/runner.ts";
import { readOptions, USAGE, type ReviewOptions } from "./options.ts";
import { duration, noReview, reportOf } from "./report.ts";

/** What the command says, and the exit code it says it with. */
export interface Answer {
  readonly code: 0 | 1 | 2;
  readonly out?: string;
  readonly err?: string;
}

/** What the command finds around it when it starts. Nothing else is read from there later. */
export interface Surroundings {
  readonly folder: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** The home folder of the person. */
  readonly home: string;
  readonly cancel: AbortSignal;
  /** Says something before the answer is there. */
  readonly tell: (text: string) => void;
}

export async function answerTo(
  args: readonly string[],
  surroundings: Surroundings,
): Promise<Answer> {
  const read = readOptions(args);
  switch (read.kind) {
    case "help":
      return { code: 0, out: USAGE };
    case "wrong":
      return misunderstood(read.problem);
    case "review":
      return review(read.options, surroundings).catch((error: unknown) =>
        didNotHappen(error instanceof Error ? error.message : String(error)),
      );
  }
}

const misunderstood = (problem: string): Answer => ({
  code: 2,
  err: `${problem}\n\n${USAGE}`,
});

const didNotHappen = (reason: string): Answer => ({
  code: 1,
  err: `${noReview(reason)}\n`,
});

/** How long we bear with a model. */
const PATIENCE: Omit<ModelConnection, "address"> = {
  attempts: 4,
  firstPauseMs: 3_000,
  // The provider sends a sign of life every half a minute while the model thinks.
  silenceLimitMs: 120_000,
};

const GIT_TIME_LIMIT_MS = 60_000;

/** Whatever can be missing is looked for first, before a request costs something. */
async function review(
  options: ReviewOptions,
  { folder, environment, home, cancel, tell }: Surroundings,
): Promise<Answer> {
  const reviewer = await readDefinition("bugs");
  if (!reviewer.ok)
    return didNotHappen(`the reviewer cannot be read: ${reviewer.problem}`);
  const { definition } = reviewer;
  const { limits } = definition;
  if ((options.timeLimitMs ?? 0) > limits.timeMs)
    return misunderstood(
      `--time-limit can only lower the limit: at most ${limits.timeMs / 1_000} seconds`,
    );
  const model = readModelAddress(environment);
  if (!model.ok) return didNotHappen(model.problem);

  const program: GitProgram = {
    searchPath: environment["PATH"] ?? "",
    timeLimitMs: GIT_TIME_LIMIT_MS,
  };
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
    { ...PATIENCE, address: model.address },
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
