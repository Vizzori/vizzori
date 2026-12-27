import { join } from "node:path";
import { collect, type NotCollected } from "../../collect/collect.ts";
import type { CommitSha } from "../../git/commit.ts";
import { readHostAccess } from "../../host/address.ts";
import type { HostProblem } from "../../host/request.ts";
import { findMessage, writeMessage } from "../../publish/message.ts";
import { gitOf, type Answer, type Surroundings } from "../answer.ts";
import type { ReviewOptions } from "../options.ts";
import { indent, noReview, publicReportOf } from "../report.ts";
import {
  answerAbout,
  conduct,
  didNotHappen,
  inTime,
  orWhyNot,
  readTools,
  stateFolder,
} from "./conduct.ts";

/** `vizzori review --pull-request`: what a pull request adds. The result goes into its one message. */
export function reviewPullRequest(
  link: string,
  options: ReviewOptions,
  surroundings: Surroundings,
): Promise<Answer> {
  const { environment, cancel, tell } = surroundings;
  return orWhyNot(async () => {
    const ready = await readTools(surroundings);
    if (!ready.ok) return ready.answer;
    const { definition, connection } = ready.tools;
    const host = readHostAccess(environment, link);
    if (!host.ok) return didNotHappen(host.problem);
    const { place, readKey, writeKey } = host.access;

    tell(`Fetches the code of number ${place.number} in ${place.project}.\n`);
    const collected = await collect(
      { place, key: readKey },
      {
        folder: join(stateFolder(surroundings), "code"),
        program: gitOf(surroundings),
      },
      definition,
      cancel,
    );
    if (!collected.ok) return didNotHappen(whyNotCollected(collected.why));
    const { head, base, settings } = collected;
    // A review nobody could be told of would cost as much as any other.
    const messages = place.messages(writeKey);
    const found = await findMessage(messages, cancel);
    if (!found.ok)
      return didNotHappen(`the message cannot be written: ${whyNot(found)}`);

    const say = async (
      answer: Answer,
      report: string,
      settingsFrom: string | undefined,
    ): Promise<Answer> => {
      const message = {
        reviewer: definition.id,
        commit: head.commit,
        settings: settingsFrom,
        report: { untrusted: report },
      };
      const written = await writeMessage(messages, message, cancel);
      return written.ok
        ? withLink(answer, written.value)
        : withoutMessage(answer, written);
    };
    if (!settings.ok) {
      const { problem, commit } = settings;
      return say(
        didNotHappen(problem),
        noReview(problem),
        commit === undefined ? undefined : shown(commit),
      );
    }
    const limited = inTime(settings.reviewer, options);
    if (!limited.ok) return limited.answer;
    const { reviewer } = limited;
    const order = { head, base, reviewer };
    const conducted = await conduct(connection, order, options, surroundings);
    const answer = answerAbout(conducted);
    // Whoever stopped it knows, and what the message says about the commit before is still true.
    if (conducted.kind === "not begun" || cancel.aborted) return answer;
    const report =
      conducted.kind === "recorded"
        ? publicReportOf(conducted.record)
        : noReview("its record cannot be stored.");
    const { file } = reviewer.sources;
    return say(
      answer,
      report,
      file === undefined ? "the release" : shown(file),
    );
  }, surroundings);
}

const shown = (commit: CommitSha): string => `commit \`${commit}\``;

const withLink = (answer: Answer, link: string): Answer =>
  answer.code === 0
    ? { ...answer, out: `${answer.out ?? ""}Message: ${link}\n` }
    : { ...answer, err: `${answer.err ?? ""}Message: ${link}\n` };

/** The person still gets what was paid for. */
const withoutMessage = (answer: Answer, problem: HostProblem): Answer => ({
  ...answer,
  code: 1,
  err: `${answer.err ?? ""}The message was not written: ${whyNot(problem)}\n`,
});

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

function whyNot({ reason, detail }: HostProblem): string {
  return detail === ""
    ? REASONS[reason]
    : `${REASONS[reason]}\n${indent(detail)}`;
}

const REASONS: Readonly<Record<HostProblem["reason"], string>> = {
  "no answer": "the code host did not answer.",
  "token not accepted": "the code host did not accept the token.",
  "not allowed": "the code host does not allow it.",
  "not found": "the code host has nothing there, or the token may not see it.",
  moved: "the code host says that it moved. Use the new link.",
  refused: "the code host refused the request.",
  "answer unreadable": "the code host gave an answer that cannot be read.",
  stopped: "it was stopped.",
};
