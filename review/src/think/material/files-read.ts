import type { Change, ChangedFile } from "../../git/change/change.ts";
import type { Reading } from "../tools/answers.ts";
import { isShownWhole } from "./change-text.ts";

/**
 * The changed files the reviewer has read. A file counts when every line the change added or removed
 * reached the model, in the diff or through a tool. One it opened and read in part does not count,
 * and neither does a binary file, which nobody can read. `diffs` are the files whose whole diff a
 * tool has shown.
 */
export function filesRead(
  { files }: Change,
  shownWhole: readonly string[],
  {
    readings,
    diffs,
  }: {
    readonly readings: readonly Reading[];
    readonly diffs: ReadonlySet<string>;
  },
): readonly string[] {
  return files
    .filter(
      (file) =>
        shownWhole.includes(file.path) ||
        (diffs.has(file.path) && file.hunks.flat().every(isShownWhole)) ||
        isReadByTool(file, readings),
    )
    .map(({ path }) => path);
}

function isReadByTool(
  { path, hunks }: ChangedFile,
  readings: readonly Reading[],
): boolean {
  const own = readings.filter((reading) => reading.path === path);
  const lines = hunks.flat();
  const added = lines.filter((line) => line.kind === "added");
  return (
    added.length > 0 &&
    // The file is read at the commit under review. What the change removed is not there.
    lines.every((line) => line.kind !== "removed") &&
    added.every(
      (line) =>
        isShownWhole(line) &&
        own.some(({ from, to }) => from <= line.new && line.new <= to),
    )
  );
}
