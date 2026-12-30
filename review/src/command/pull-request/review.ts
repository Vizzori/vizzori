import { collect, type NotCollected } from "../../collect/collect.ts";
import { SETTINGS_FILE } from "../../collect/settings/file.ts";
import { showInvisible } from "../../finding/untrusted.ts";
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
  inTime,
  olderSettings,
  orWhyNot,
  readTools,
  stateFolder,
} from "../review/conduct.ts";
import {
  BROKE,
  NO_SETTINGS,
  type Began,
  type MessageSource,
  type Silent,
} from "./message-source.ts";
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
  const { environment, tell, cancel } = surroundings;
  const beganAt = Date.now();
  /** Since then the pull request can hear why there was no review. */
  let commit: CommitSha | undefined;
  const handOn = (source: MessageSource | Began | Silent): void =>
    surroundings.handOn(source);
  let from = NO_SETTINGS;
  const because = (reason: string, settings?: CommitSha): void => {
    if (commit !== undefined)
      handOn({ ...from, kind: "reason", commit, settings, reason, beganAt });
  };
  return orWhyNot(async () => {
    const ready = await readTools(surroundings);
    if (!ready.ok) return ready.answer;
    const { definition, connection } = ready.tools;
    const host = readHostAccess(environment, link, "read");
    if (!host.ok) return didNotHappen(host.problem);
    const { place } = host.access;

    tell(`Fetches the code of number ${place.number} in ${place.project}.\n`);
    try {
      const collected = await collect(
        host.access,
        {
          state: stateFolder(surroundings),
          program: gitOf(surroundings),
          onHead(head) {
            commit = head;
            handOn({ kind: "began", commit, beganAt });
          },
        },
        definition,
        patienceOf(surroundings),
      );
      if (!collected.ok) {
        const { why } = collected;
        // Nobody asked for reviews there, so nothing went wrong.
        if (why.kind === "other branch") {
          handOn({ kind: "silent" });
          return { code: 0, err: `Not reviewed: ${whyNotCollected(why)}\n` };
        }
        // Closed, or pushed to again and again: nobody waits for a word about this commit.
        if (why.kind === "not open" || why.kind === "head gone")
          handOn({ kind: "silent" });
        else because(inPublic(why));
        return didNotHappen(whyNotCollected(why));
      }
      const { head, base, settings, skipped } = collected;
      const { mistake, wishes } = settings;
      from = { language: wishes.language, mistake };
      if (mistake !== undefined) tell(olderSettings(mistake));
      if (collected.fromFork)
        tell("It comes from a fork: its author may have no rights here.\n");
      if (skipped) {
        const { skipLabel: label } = wishes;
        handOn({
          ...from,
          kind: "skipped",
          commit: head.commit,
          label,
          beganAt,
        });
        return { code: 0, err: `Not reviewed: it has the label ${label}.\n` };
      }
      const limited = inTime(settings.reviewer, options);
      if (!limited.ok) {
        handOn({ kind: "silent" });
        return limited.answer;
      }
      const { reviewer } = limited;
      const order = { head, base, reviewer };
      const conducted = await conduct(connection, order, options, surroundings);
      if (conducted.kind === "recorded")
        handOn({ ...from, kind: "record", file: conducted.file });
      else because("its record cannot be stored.", reviewer.sources.file);
      return answerAbout(conducted);
    } catch (error) {
      if (!cancel.aborted) because(BROKE);
      throw error;
    }
  }, surroundings);
}

/** What git or the other side said can name a folder of this computer, or an account. */
function inPublic(why: NotCollected): string {
  switch (why.kind) {
    case "not read":
      return whyNotCollected({
        ...why,
        problem: { ...why.problem, detail: "" },
      });
    case "no code":
      return "its code cannot be fetched.";
    case "not open":
    case "head gone":
    case "other branch":
      return whyNotCollected(why);
  }
}

function whyNotCollected(why: NotCollected): string {
  switch (why.kind) {
    case "not read":
      return `the pull request cannot be read: ${whyNot(why.problem)}`;
    case "not open":
      return "the pull request is not open.";
    case "other branch":
      return `it goes to ${showInvisible(why.branch)}, and that is neither the main branch nor one of the "branches" in ${SETTINGS_FILE}.`;
    case "head gone":
      return "its head changed while it was read. The same command reads the new one.";
    case "no code":
      return `its code cannot be fetched.\n${why.detail}`;
  }
}
