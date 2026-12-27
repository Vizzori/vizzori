import type { Change, ChangedFile, DiffLine } from "../../git/change/change.ts";
import { shownPath } from "../../git/path.ts";
import { shorten } from "../tools/tool.ts";

const MAX_LINE = 2_000;
/** In characters. The whole is roughly 100,000 tokens: half a dollar of the three a run may cost. */
const MAX_FILE = 60_000;
const MAX_CHANGE = 300_000;

export interface ShownChange {
  readonly text: string;
  /** Files whose lines are not in the text. The model knows their names. */
  readonly notShown: readonly string[];
}

/**
 * The change as the model reads it. Every line of code begins with a sign and a number, so nothing
 * in the code can look like a heading of ours.
 */
export function showChange({ files }: Change): ShownChange {
  const notShown: string[] = [];
  let left = MAX_CHANGE;
  const parts = files.map((file) => {
    const lines = showLines(file);
    if (lines.length > Math.min(left, MAX_FILE)) {
      notShown.push(file.path);
      return `${heading(file)}\n\nNot shown: the diff of this file is too long. ${whereToRead(file)}`;
    }
    left -= lines.length;
    return `${heading(file)}\n\n${lines}`;
  });
  return { text: parts.join("\n\n"), notShown };
}

function heading({ path, status, before }: ChangedFile): string {
  const from = before === undefined ? "" : ` from ${shownPath(before)}`;
  return `## ${shownPath(path)} (${status}${from})`;
}

function whereToRead({ status }: ChangedFile): string {
  return status === "deleted"
    ? "It no longer exists after the change."
    : "Read it with the tools.";
}

function showLines({ hunks, binary }: ChangedFile): string {
  if (binary) return "A binary file.";
  if (hunks.length === 0) return "No line of it changed.";
  return hunks
    .map((hunk) => hunk.map(showLine).join("\n"))
    .join("\n\n[lines that did not change]\n\n");
}

function showLine(line: DiffLine): string {
  const text = shorten(line.text, MAX_LINE);
  switch (line.kind) {
    case "context":
      return `  ${line.new} | ${text}`;
    case "added":
      return `+ ${line.new} | ${text}`;
    case "removed":
      return `- ${line.old} | ${text}`;
  }
}
