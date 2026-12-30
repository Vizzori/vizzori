import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { SETTINGS_FILE } from "../../collect/settings/file.ts";
import { readRelease } from "../../collect/settings/service.ts";
import type { CommitSha } from "../../git/commit.ts";
import type { ModelConnection } from "../../model/ask.ts";
import type { RunRecord } from "../../record/record.ts";
import { takePlace } from "../../record/store.ts";
import type { Release } from "../../reviewer/release.ts";
import { withTimeLimit, type Reviewer } from "../../reviewer/reviewer.ts";
import { runReview, type ReviewOrder } from "../../think/runner.ts";
import {
  connectionOf,
  gitOf,
  messageOf,
  misunderstood,
  type Answer,
  type Surroundings,
} from "../answer.ts";
import { USAGE, type ReviewOptions } from "../options.ts";
import { duration, noReview, reportOf } from "../report.ts";
import { misplaced, SERVICE_SETTINGS } from "./service-file.ts";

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
  readonly release: Release;
  readonly connection: ModelConnection;
}

/** Whatever can be missing is looked for first, before a request costs something. */
export async function readTools(
  surroundings: Surroundings,
): Promise<
  | { readonly ok: true; readonly tools: Tools }
  | { readonly ok: false; readonly answer: Answer }
> {
  const read = await releaseFor(surroundings);
  if (!read.ok) return read;
  const { release } = read;
  const model = connectionOf(surroundings, release.models);
  return model.ok
    ? { ok: true, tools: { release, connection: model.connection } }
    : { ok: false, answer: didNotHappen(model.problem) };
}

/** `repositories` are those under review: the one of this folder, if nobody names others. */
export async function releaseFor(
  surroundings: Surroundings,
  repositories: readonly string[] = [surroundings.folder],
): Promise<
  | { readonly ok: true; readonly release: Release }
  | { readonly ok: false; readonly answer: Answer }
> {
  const { environment, cancel } = surroundings;
  const file = environment[SERVICE_SETTINGS] || undefined;
  if (file !== undefined) {
    const git = gitOf(surroundings);
    const problem = await misplaced(file, repositories, git, cancel);
    if (problem !== undefined)
      return { ok: false, answer: didNotHappen(problem) };
  }
  const read = await readRelease(file);
  return read.ok ? read : { ok: false, answer: didNotHappen(read.problem) };
}

/** A slip in the settings stops nothing. But somebody has to hear of it. */
export const olderSettings = (mistake: string): string =>
  `The last settings that could be read are used, because ${mistake}\n`;

type Picked =
  | { readonly ok: true; readonly reviewers: readonly Reviewer[] }
  | { readonly ok: false; readonly answer: Answer };

export const several = ({ reviewers }: Picked & { readonly ok: true }) =>
  reviewers.length > 1;

/** The one a person named, or else all that are on. When none is, the first one says so. */
export function pick(
  all: readonly Reviewer[],
  { reviewer: name, record, timeLimitMs }: ReviewOptions,
): Picked {
  const wrong = (problem: string): Picked => ({
    ok: false,
    answer: misunderstood(problem, USAGE),
  });
  const on = all.filter(({ definition }) => definition.mode === "on");
  const picked =
    name !== undefined
      ? all.filter(({ definition }) => definition.id === name)
      : on.length > 0
        ? on
        : all.slice(0, 1);
  const names = (of: readonly Reviewer[]): string =>
    of.map(({ definition }) => definition.id).join(", ");
  if (picked.length === 0)
    return wrong(`--reviewer needs one of these: ${names(all)}`);
  if (picked.length > 1 && record !== undefined)
    return wrong(
      `--record holds one review. Name one with --reviewer: ${names(picked)}`,
    );
  if (timeLimitMs === undefined) return { ok: true, reviewers: picked };
  // The person may be in more of a hurry than the settings are, and never in less.
  const most = Math.min(
    ...picked.map(({ definition }) => definition.limits.timeMs),
  );
  return timeLimitMs <= most
    ? {
        ok: true,
        reviewers: picked.map((one) => withTimeLimit(one, timeLimitMs)),
      }
    : wrong(
        `--time-limit can only lower the limit: at most ${most / 1_000} seconds`,
      );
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

/** What the person who started the review reads. With several reviewers, each has its name above. */
export function answerAbout(conducted: Conducted, reviewer?: string): Answer {
  const above = reviewer === undefined ? "" : `Reviewer ${reviewer}\n\n`;
  if (conducted.kind !== "recorded")
    return didNotHappen(
      `${reviewer === undefined ? "its" : `${reviewer}: its`} record cannot be stored.\n${conducted.problem}`,
    );
  const { failed, text } = reportOf(conducted.record);
  const said = `${above}${text}\nRecord: ${conducted.file}\n`;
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
