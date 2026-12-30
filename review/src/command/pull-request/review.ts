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
  inTime,
  orWhyNot,
  readTools,
  stateFolder,
} from "../review/conduct.ts";
import {
  BROKE,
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
  const because = (reason: string, settings?: CommitSha): void => {
    if (commit !== undefined)
      handOn({ kind: "reason", commit, settings, reason, beganAt });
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
        // Closed, or pushed to again and again: nobody waits for a word about this commit.
        if (why.kind === "not open" || why.kind === "head gone")
          handOn({ kind: "silent" });
        else because(inPublic(why));
        return didNotHappen(whyNotCollected(why));
      }
      const { head, base, settings } = collected;
      if (!settings.ok) {
        because(settings.problem, settings.commit);
        return didNotHappen(settings.problem);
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
        handOn({ kind: "record", file: conducted.file });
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
      return whyNotCollected(why);
  }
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
