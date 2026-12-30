import { collect, type NotCollected } from "../../collect/collect.ts";
import type { CommitSha } from "../../git/commit.ts";
import { readHostAccess } from "../../host/address.ts";
import {
  gitOf,
  patienceOf,
  type Answer,
  type Surroundings,
} from "../answer.ts";
import type { ReviewOptions } from "../options.ts";
import {
  answerAbout,
  conduct,
  didNotHappen,
  orWhyNot,
  pick,
  readTools,
  stateFolder,
} from "../review/conduct.ts";
import type { MessageSource } from "./message-source.ts";
import { whyNot } from "./why-not.ts";

/**
 * `vizzori review --pull-request --no-message`: what a pull request adds. This process reads the
 * text of a stranger, so it has no key that writes. It hands on what a message can be made of.
 */
export function reviewWithoutMessage(
  link: string,
  options: ReviewOptions,
  surroundings: Surroundings,
): Promise<Answer> {
  const { environment, tell } = surroundings;
  const handOn = (source: MessageSource): void => surroundings.handOn(source);
  return orWhyNot(async () => {
    const ready = await readTools(surroundings);
    if (!ready.ok) return ready.answer;
    const { release, connection } = ready.tools;
    const host = readHostAccess(environment, link, "read");
    if (!host.ok) return didNotHappen(host.problem);
    const { place } = host.access;

    tell(`Fetches the code of number ${place.number} in ${place.project}.\n`);
    const collected = await collect(
      host.access,
      { state: stateFolder(surroundings), program: gitOf(surroundings) },
      release,
      patienceOf(surroundings),
    );
    if (!collected.ok) return didNotHappen(whyNotCollected(collected.why));
    const { head, base, settings } = collected;
    const because = (reason: string, file: CommitSha | undefined): void =>
      handOn({ kind: "reason", commit: head.commit, settings: file, reason });
    if (!settings.ok) {
      because(settings.problem, settings.commit);
      return didNotHappen(settings.problem);
    }
    const picked = pick(settings.reviewers, options);
    if (!picked.ok) return picked.answer;
    const [reviewer, ...others] = picked.reviewers;
    if (reviewer === undefined || others.length > 0) {
      const names = picked.reviewers.map(({ definition }) => definition.id);
      const reason = `the message holds the review of one reviewer so far, and ${names.length} are on: ${names.join(", ")}. Say with --reviewer which one.`;
      because(reason, picked.reviewers[0]?.sources.file);
      return didNotHappen(reason);
    }
    const order = { head, base, reviewer };
    const conducted = await conduct(connection, order, options, surroundings);
    if (conducted.kind === "recorded")
      handOn({ kind: "record", file: conducted.file });
    if (conducted.kind === "not recorded")
      because("its record cannot be stored.", reviewer.sources.file);
    return answerAbout(conducted);
  }, surroundings);
}

function whyNotCollected(why: NotCollected): string {
  switch (why.kind) {
    case "not read":
      return `the pull request cannot be read: ${whyNot(why.problem)}`;
    case "not open":
      return "the pull request is not open.";
    case "head gone":
      return "its head changed while it was read. The same command reads the new one.";
    case "no code":
      return `its code cannot be fetched.\n${why.detail}`;
  }
}
