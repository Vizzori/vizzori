import type { HostProblem } from "../../host/request.ts";
import { indent } from "../finding-text.ts";
import { duration } from "../report.ts";

/** Why a code host did not do what we asked, for a person. */
export function whyNot(problem: HostProblem): string {
  const { reason, detail } = problem;
  const why =
    problem.reason === "asked too often"
      ? `${REASONS[reason]} It needs a pause of ${duration(problem.pauseMs)}.`
      : REASONS[reason];
  return detail === "" ? why : `${why}\n${indent(detail)}`;
}

const REASONS: Readonly<Record<HostProblem["reason"], string>> = {
  "no answer": "the code host did not answer.",
  "asked too often": "the code host gets too many requests.",
  "token not accepted": "the code host did not accept the token.",
  "not allowed": "the code host does not allow it.",
  "not found": "the code host has nothing there, or the token may not see it.",
  moved: "the code host says that it moved. Use the new link.",
  refused: "the code host refused the request.",
  "answer unreadable": "the code host gave an answer that cannot be read.",
  stopped: "it was stopped.",
};
