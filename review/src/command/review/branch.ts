import {
  HOW_TO_MEND,
  lastGoodSettings,
} from "../../collect/settings/repository/last-good.ts";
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
  olderSettings,
  orWhyNot,
  pick,
  readTools,
  several,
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
    const { release, connection } = ready.tools;
    const program = gitOf(surroundings);
    const repository = await findRepository({ folder, program }, cancel);
    if (repository === undefined)
      return didNotHappen(`${folder} is not in a git repository.`);
    const sides = await findSides(repository, branches, cancel);
    if (!sides.ok) return didNotHappen(sides.problem);
    const { head, base } = sides;
    const from = { ...repository, commit: base };
    const settings = await lastGoodSettings(from, release, cancel);
    if (!settings.ok)
      return didNotHappen(`${settings.problem}\n${HOW_TO_MEND}`);
    if (settings.mistake !== undefined)
      surroundings.tell(olderSettings(settings.mistake));
    const picked = pick(settings.reviewers, options);
    if (!picked.ok) return picked.answer;
    const answers: Answer[] = [];
    for (const reviewer of picked.reviewers) {
      const order = { head, base, reviewer };
      const { id } = reviewer.definition;
      const conducted = await conduct(connection, order, options, surroundings);
      answers.push(answerAbout(conducted, several(picked) ? id : undefined));
    }
    return together(answers);
  }, surroundings);
}

/** Of several reviews, each says for itself whether it happened. All of them have to. */
function together(answers: readonly Answer[]): Answer {
  const said = (from: "out" | "err"): string =>
    answers.flatMap((one) => one[from] ?? []).join("\n");
  return {
    code: answers.every(({ code }) => code === 0) ? 0 : 1,
    out: said("out"),
    err: said("err"),
  };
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
