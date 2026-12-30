import { lastGoodSettings } from "../../collect/settings/repository/last-good.ts";
import {
  findCommit,
  findRepository,
  type Repository,
} from "../../git/snapshot.ts";
import type { ReviewOrder } from "../../think/runner.ts";
import { gitOf, type Answer, type Surroundings } from "../answer.ts";
import type { Branches, ReviewOptions } from "../options.ts";
import {
  answerAbout,
  conduct,
  didNotHappen,
  inTime,
  olderSettings,
  orWhyNot,
  readTools,
} from "./conduct.ts";

/** `vizzori review`: one branch, or any two commits, of the repository in this folder. */
export function reviewBranch(
  branches: Branches,
  options: ReviewOptions,
  surroundings: Surroundings,
): Promise<Answer> {
  const { folder, cancel } = surroundings;
  return orWhyNot(async () => {
    const ready = await readTools(surroundings);
    if (!ready.ok) return ready.answer;
    const { definition, connection } = ready.tools;
    const program = gitOf(surroundings);
    const repository = await findRepository({ folder, program }, cancel);
    if (repository === undefined)
      return didNotHappen(`${folder} is not in a git repository.`);
    const sides = await findSides(repository, branches, cancel);
    if (!sides.ok) return didNotHappen(sides.problem);
    const { head, base } = sides;
    const from = { ...repository, commit: base };
    const settings = await lastGoodSettings(from, definition, cancel);
    if (settings.mistake !== undefined)
      surroundings.tell(olderSettings(settings.mistake));
    const limited = inTime(settings.reviewer, options);
    if (!limited.ok) return limited.answer;
    const order = { head, base, reviewer: limited.reviewer };
    return answerAbout(await conduct(connection, order, options, surroundings));
  }, surroundings);
}

async function findSides(
  repository: Repository,
  names: Branches,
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
