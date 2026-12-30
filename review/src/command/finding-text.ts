import { placesOf, type Place, type Selected } from "../finding/finding.ts";
import type { Missing, Need } from "../finding/missing.ts";
import { showInvisible } from "../finding/untrusted.ts";
import { shownPath } from "../git/path.ts";

/** Its texts, one below the other. A message that is too long cuts each of them for itself. */
export type Paragraph = readonly string[];

export function showFinding(finding: Selected, number: number): Paragraph {
  const { kind, severity, confidence } = finding;
  return [
    `${number}. ${showPlaces(finding)}`,
    `   ${kind}, severity ${severity}, confidence ${confidence}`,
    indent(finding.problem.untrusted),
    indent(`Fails with: ${finding.failure.untrusted}`),
    indent(`What follows: ${finding.consequence.untrusted}`),
  ];
}

export const NEEDED: Readonly<Record<Need, string>> = {
  file: "a file",
  "previous-version": "what was changed before",
  intent: "what the change is meant to do",
  run: "something has to be run",
  "whole-repository": "the whole repository",
  "other-repository": "another repository",
  other: "something else",
};

const MOST_NEEDS = 5;

/** The words are the reviewer's. Nobody checked whether it is right, and nobody acts on it yet. */
export function showMissing(missing: readonly Missing[]): Paragraph {
  return missing.length === 0
    ? []
    : [
        "What was missing, in the words of the reviewer:",
        ...listMissing(missing),
      ];
}

export function listMissing(missing: readonly Missing[]): Paragraph {
  const more = missing.length - MOST_NEEDS;
  return [
    ...missing
      .slice(0, MOST_NEEDS)
      .flatMap(({ what, path, why }) => [
        `- ${NEEDED[what]}${path === undefined ? "" : `: ${showInvisible(shownPath(path))}`}`,
        indent(why.untrusted),
      ]),
    ...(more > 0 ? [`- ${more} more, in the record`] : []),
  ];
}

export const showPlaces = (finding: Selected): string =>
  placesOf(finding).map(showPlace).join(", ");

function showPlace({ path, side, from, to }: Place): string {
  const lines = from === to ? from : `${from}-${to}`;
  return `${showInvisible(path)}:${lines}${side === "old" ? " (before the change)" : ""}`;
}

export function indent(text: string): string {
  return showInvisible(text.replace(/\r\n?/g, "\n"))
    .trim()
    .split("\n")
    .map((line) => `   ${line}`.trimEnd())
    .join("\n");
}
