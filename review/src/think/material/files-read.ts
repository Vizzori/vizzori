import type { Change, ChangedFile } from "../../git/change/change.ts";
import type { Reading } from "../tools/read-file.ts";
import { isShownWhole } from "./change-text.ts";

/**
 * The changed files the reviewer has read. A file counts when every line the change added to it
 * reached the model, in the diff or through a tool. One it opened and read in part does not count,
 * and neither does a binary file, which nobody can read.
 */
export function filesRead(
  { files }: Change,
  shownWhole: readonly string[],
  readings: readonly Reading[],
): readonly string[] {
  return files
    .filter(
      (file) => shownWhole.includes(file.path) || isReadByTool(file, readings),
    )
    .map(({ path }) => path);
}

function isReadByTool(
  { path, hunks }: ChangedFile,
  readings: readonly Reading[],
): boolean {
  const own = readings.filter((reading) => reading.path === path);
  const added = hunks.flat().filter((line) => line.kind === "added");
  // The tools read the commit under review. What the change removed is not there.
  return (
    added.length > 0 &&
    added.every(
      (line) =>
        isShownWhole(line) &&
        own.some(({ from, to }) => from <= line.new && line.new <= to),
    )
  );
}
