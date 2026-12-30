import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { SETTINGS_FILE } from "../../collect/settings/file.ts";
import type { CommitSha } from "../../git/commit.ts";
import type { ModelConnection } from "../../model/ask.ts";
import type { RunRecord } from "../../record/record.ts";
import { takePlace } from "../../record/store.ts";
import {
  readDefinition,
  type ReviewerDefinition,
} from "../../reviewer/definition.ts";
import { withTimeLimit, type Reviewer } from "../../reviewer/reviewer.ts";
import { runReview, type ReviewOrder } from "../../think/runner.ts";
import {
  connectionOf,
  messageOf,
  misunderstood,
  type Answer,
  type Surroundings,
} from "../answer.ts";
import { USAGE, type ReviewOptions } from "../options.ts";
import { duration, noReview, reportOf } from "../report.ts";

export const didNotHappen = (reason: string): Answer => ({
  code: 1,
  err: `${noReview(reason)}\n`,
});

/** Whatever is thrown on the way, the person hears that there was no review. */
export async function orWhyNot(
  work: () => Promise<Answer>,
  { cancel }: Surroundings,
): Promise<Answer> {
  try {
    return await work();
  } catch (error) {
    return didNotHappen(cancel.aborted ? "it was stopped." : messageOf(error));
  }
}

/** What every review needs, whatever it is about. */
export interface Tools {
  /** As the release has it. What a repository wants comes on top. */
  readonly definition: ReviewerDefinition;
  readonly connection: ModelConnection;
}

/** Whatever can be missing is looked for first, before a request costs something. */
export async function readTools(
  surroundings: Surroundings,
): Promise<
  | { readonly ok: true; readonly tools: Tools }
  | { readonly ok: false; readonly answer: Answer }
> {
  const release = await readRelease();
  if (!release.ok) return release;
  const { definition } = release;
  const model = connectionOf(surroundings);
  return model.ok
    ? { ok: true, tools: { definition, connection: model.connection } }
    : { ok: false, answer: didNotHappen(model.problem) };
}

export async function readRelease(): Promise<
  | { readonly ok: true; readonly definition: ReviewerDefinition }
  | { readonly ok: false; readonly answer: Answer }
> {
  const read = await readDefinition("bugs");
  return read.ok
    ? read
    : {
        ok: false,
        answer: didNotHappen(`the reviewer cannot be read: ${read.problem}`),
      };
}

/** A slip in the settings stops nothing. But somebody has to hear of it. */
export const olderSettings = (mistake: string): string =>
  `The last settings that could be read are used, because ${mistake}\n`;

/** The person may be in more of a hurry than the settings are, and never in less. */
export function inTime(
  reviewer: Reviewer,
  { timeLimitMs }: ReviewOptions,
):
  | { readonly ok: true; readonly reviewer: Reviewer }
  | { readonly ok: false; readonly answer: Answer } {
  if (timeLimitMs === undefined) return { ok: true, reviewer };
  const { timeMs } = reviewer.definition.limits;
  return timeLimitMs <= timeMs
    ? { ok: true, reviewer: withTimeLimit(reviewer, timeLimitMs) }
    : {
        ok: false,
        answer: misunderstood(
          `--time-limit can only lower the limit: at most ${timeMs / 1_000} seconds`,
          USAGE,
        ),
      };
}

export type Conducted =
  | {
      readonly kind: "recorded";
      readonly record: RunRecord;
      readonly file: string;
    }
  /** It ran, and what came out is lost. */
  | { readonly kind: "not recorded"; readonly problem: string }
  | { readonly kind: "not begun"; readonly problem: string };

export async function conduct(
  connection: ModelConnection,
  order: ReviewOrder,
  { record }: ReviewOptions,
  surroundings: Surroundings,
): Promise<Conducted> {
  const { folder, cancel, tell } = surroundings;
  const taken = await takePlace(
    record === undefined
      ? join(stateFolder(surroundings), "runs", nameForRecord())
      : resolve(folder, record),
  );
  if (!taken.ok) return { kind: "not begun", problem: taken.problem };
  const { definition, sources } = order.reviewer;
  if (definition.mode === "on")
    tell(
      `${definition.id} reviews with ${definition.model}, for at most ${duration(definition.limits.timeMs)}. Ctrl+C stops it.\nSettings: ${sources.file === undefined ? "the release" : placeOf(sources.file)}.\n`,
    );
  const end = await runReview(connection, order, taken.place, cancel);
  return end.ok
    ? { kind: "recorded", record: end.record, file: taken.place.file }
    : { kind: "not recorded", problem: end.problem };
}

export const placeOf = (commit: CommitSha): string =>
  `${SETTINGS_FILE} at ${commit}`;

/** What the person who started the review reads. */
export function answerAbout(conducted: Conducted): Answer {
  if (conducted.kind !== "recorded")
    return didNotHappen(`its record cannot be stored.\n${conducted.problem}`);
  const { failed, text } = reportOf(conducted.record);
  const said = `${text}\nRecord: ${conducted.file}\n`;
  return failed ? { code: 1, err: said } : { code: 0, out: said };
}

/** Outside every repository: a review leaves nothing in one. */
export function stateFolder({ environment, home }: Surroundings): string {
  const state = environment["XDG_STATE_HOME"] || join(home, ".local", "state");
  return join(state, "vizzori");
}

function nameForRecord(): string {
  const now = new Date().toISOString().replace(/[:.]/g, "-");
  return `${now}-${randomUUID().slice(0, 8)}.json`;
}
