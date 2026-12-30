import { placesOf, type Place, type Selected } from "../finding/finding.ts";
import type { Missing, Need } from "../finding/missing.ts";
import { showInvisible } from "../finding/untrusted.ts";
import { shownPath } from "../git/path.ts";
import type { Earlier } from "../publish/memory/shown.ts";

/** Its texts, one below the other. A message that is too long cuts each of them for itself. */
export type Paragraph = readonly string[];

/** What people know already, below what is new. The numbers go on. */
export function showEarlier(
  earlier: readonly Earlier[],
  above = 0,
): readonly Paragraph[] {
  if (earlier.length === 0) return [];
  return [
    ["Shown before:"],
    ...earlier.map((one, at) =>
      showFinding(one.finding, above + at + 1, sinceWhen(one)),
    ),
  ];
}

/** Nobody checked whether it was fixed, so this does not say so. */
function sinceWhen({ first, last, again }: Earlier): readonly string[] {
  const since = `   First shown for commit ${short(first)}.`;
  const lines = `Its lines are those of commit ${short(last)}.`;
  switch (again) {
    case true:
      return [`${since} Found again.`];
    case false:
      return [`${since} Not found again. ${lines}`];
    case undefined:
      return [`${since} ${lines}`];
  }
}

/** The whole name would be taken for a key, and cut out. */
const short = (commit: string): string => commit.slice(0, 12);

export function showFinding(
  finding: Selected,
  number: number,
  more: readonly string[] = [],
): Paragraph {
  const { kind, severity, confidence } = finding;
  return [
    `${number}. ${placesOf(finding).map(showPlace).join(", ")}`,
    `   ${kind}, severity ${severity}, confidence ${confidence}`,
    ...more,
    indent(finding.problem.untrusted),
    indent(`Fails with: ${finding.failure.untrusted}`),
    indent(`What follows: ${finding.consequence.untrusted}`),
  ];
}

const NEEDED: Readonly<Record<Need, string>> = {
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
  if (missing.length === 0) return [];
  const more = missing.length - MOST_NEEDS;
  return [
    "What was missing, in the words of the reviewer:",
    ...missing
      .slice(0, MOST_NEEDS)
      .flatMap(({ what, path, why }) => [
        `- ${NEEDED[what]}${path === undefined ? "" : `: ${showInvisible(shownPath(path))}`}`,
        indent(why.untrusted),
      ]),
    ...(more > 0 ? [`- ${more} more, in the record`] : []),
  ];
}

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
