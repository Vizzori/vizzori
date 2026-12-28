import type { HostProblem } from "../../host/request.ts";
import { indent } from "../finding-text.ts";

/** Why a code host did not do what we asked, for a person. */
export function whyNot({ reason, detail }: HostProblem): string {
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
