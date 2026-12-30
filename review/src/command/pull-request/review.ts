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
import type { PullRequestOptions } from "../options.ts";
import {
  answerAbout,
  conduct,
  didNotHappen,
  olderSettings,
  orWhyNot,
  pick,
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
  options: PullRequestOptions,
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
    const { release, connection } = ready.tools;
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
          asked: options.asked,
          onHead(head) {
            commit = head;
            handOn({ kind: "began", commit, beganAt });
          },
        },
        release,
        patienceOf(surroundings),
      );
      if (!collected.ok) {
        const { why } = collected;
        // Nobody asked for reviews there, so nothing went wrong.
        if (why.kind === "other branch" && why.mistake === undefined) {
          handOn({ kind: "silent" });
          return { code: 0, err: `Not reviewed: ${whyNotCollected(why)}\n` };
        }
        // Nobody waits for a word about one that is closed.
        if (why.kind === "not open") handOn({ kind: "silent" });
        else because(inPublic(why));
        return didNotHappen(whyNotCollected(why));
      }
      const { head, base, settings, skipped } = collected;
      const { mistake, wishes } = settings;
      const all = settings.reviewers.map(({ definition }) => definition);
      from = {
        language: wishes.language,
        mistake,
        reviewers: all.map(({ id }) => id),
        off: all.filter(({ mode }) => mode === "off").map(({ id }) => id),
      };
      if (mistake !== undefined) tell(olderSettings(mistake));
      if (collected.fromFork)
        tell("It comes from a fork: its author may have no rights here.\n");
      if (skipped !== undefined) {
        const { label } = skipped;
        handOn({
          ...from,
          kind: "skipped",
          commit: head.commit,
          settings: settings.reviewers[0]?.sources.file,
          ...skipped,
          beganAt,
        });
        return { code: 0, err: `Not reviewed: it has the label ${label}.\n` };
      }
      const picked = pick(settings.reviewers, options);
      if (!picked.ok) {
        handOn({ kind: "silent" });
        return picked.answer;
      }
      const [reviewer, ...others] = picked.reviewers;
      if (reviewer === undefined || others.length > 0) {
        const names = picked.reviewers.map(({ definition }) => definition.id);
        const reason = `one reviewer looks at a pull request at a time so far, and ${names.length} are on: ${names.join(", ")}. Say with --reviewer which one.`;
        because(reason, picked.reviewers[0]?.sources.file);
        return didNotHappen(reason);
      }
      // The same time as in a message without a result: by it the later one of two is known.
      const order = { head, base, reviewer, beganAt };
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

const HEAD_GONE =
  "its head changed while it was read, or the code host does not hand it out yet.";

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
    case "head gone":
      return HEAD_GONE;
    case "not open":
    case "no settings":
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
      return why.mistake !== undefined
        ? `it goes to ${showInvisible(why.branch)}, and whether that branch is reviewed is not known, because ${why.mistake}`
        : `it goes to ${showInvisible(why.branch)}, and that is neither the main branch nor one of the "branches" in ${SETTINGS_FILE}. Without --unasked it is reviewed.`;
    case "head gone":
      return `${HEAD_GONE} The same command reads it again.`;
    case "no settings":
      return why.problem;
    case "no code":
      return `its code cannot be fetched.\n${why.detail}`;
  }
}
