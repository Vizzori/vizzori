import type { Change, ChangedFile, DiffLine } from "../../git/change/change.ts";
import { shownPath } from "../../git/path.ts";
import { MAX_LINE_LENGTH, shorten } from "../tools/tool.ts";

/** In characters. The whole is roughly 100,000 tokens: half a dollar of the three a run may cost. */
const MAX_FILE = 60_000;
const MAX_CHANGE = 300_000;

export interface ShownChange {
  readonly text: string;
  /** Files that are in the text with all their lines. The model knows the names of the others. */
  readonly whole: readonly string[];
}

/**
 * The change as the model reads it. Every line of code begins with a sign and a number, so nothing
 * in the code can look like a heading of ours.
 */
export function showChange({ files }: Change): ShownChange {
  const whole: string[] = [];
  let left = MAX_CHANGE;
  const parts = files.map((file) => {
    const lines = showLines(file);
    if (lines.length > Math.min(left, MAX_FILE)) {
      return `${heading(file)}\n\nNot shown: the diff of this file is too long. ${whereToRead(file)}`;
    }
    left -= lines.length;
    if (!file.binary && file.hunks.flat().every(isShownWhole))
      whole.push(file.path);
    return `${heading(file)}\n\n${lines}`;
  });
  return { text: parts.join("\n\n"), whole };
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
  const text = shorten(line.text, MAX_LINE_LENGTH);
  switch (line.kind) {
    case "context":
      return `  ${line.new} | ${text}`;
    case "added":
      return `+ ${line.new} | ${text}`;
    case "removed":
      return `- ${line.old} | ${text}`;
  }
}

export function isShownWhole({ text }: DiffLine): boolean {
  return text.length <= MAX_LINE_LENGTH;
}
