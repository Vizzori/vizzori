import { isUtf8 } from "node:buffer";
import { GitFailure } from "../process.ts";
import type { ChangedFile, DiffLine, ListedFile } from "./change.ts";

/**
 * Reads what `git diff-tree -z --raw --patch` writes: first a list of files with exact names, then
 * their diffs in the same order. The names come only from the list, and a line of code is counted,
 * not recognised, so a file that contains a diff cannot pass for one.
 */
export function parseDiff(out: Buffer): readonly ChangedFile[] {
  const { files, patch } = readList(out.toString("utf8"));
  const fine = isUtf8(out);
  const diffs = readPatch(patch);
  const result = files.map(({ diffs: own, ...file }) => {
    const taken = diffs.splice(0, own);
    if (taken.length !== own) throw unreadable();
    const damaged =
      !fine &&
      taken.some(({ hunks }) =>
        hunks.flat().some(({ text }) => text.includes("\uFFFD")),
      );
    return {
      ...file,
      binary: taken.some(({ binary }) => binary),
      ...(damaged ? { damaged } : {}),
      hunks: taken.flatMap(({ hunks }) => hunks),
    };
  });
  if (diffs.length > 0) throw unreadable();
  return result;
}

/** Reads the list alone, as git writes it without `--patch`. */
export function parseList(out: string): readonly ListedFile[] {
  return readList(out).files;
}

type Listed = ListedFile & {
  /** A file that became a link is deleted and written again: two diffs. */
  readonly diffs: 1 | 2;
};

/** `:<mode> <mode> <object> <object> <status>`, then one path or two, each ended by a zero byte. */
function readList(out: string): { files: readonly Listed[]; patch: string } {
  const files: Listed[] = [];
  let at = 0;
  const next = (): string => {
    const end = out.indexOf("\0", at);
    if (end === -1) throw unreadable();
    const field = out.slice(at, end);
    at = end + 1;
    return field;
  };
  while (out[at] === ":") {
    const letter = / ([A-Z])\d*$/.exec(next())?.[1];
    const path = next();
    switch (letter) {
      case "A":
        files.push({ path, status: "added", diffs: 1 });
        break;
      case "D":
        files.push({ path, status: "deleted", diffs: 1 });
        break;
      case "M":
        files.push({ path, status: "changed", diffs: 1 });
        break;
      case "T":
        files.push({ path, status: "changed", diffs: 2 });
        break;
      case "R":
        files.push({ path: next(), status: "moved", before: path, diffs: 1 });
        break;
      case "C":
        files.push({ path: next(), status: "added", before: path, diffs: 1 });
        break;
      case undefined:
      default:
        throw unreadable();
    }
  }
  return { files, patch: files.length === 0 ? "" : out.slice(at + 1) };
}

interface Diff {
  binary: boolean;
  readonly hunks: DiffLine[][];
}

function readPatch(patch: string): Diff[] {
  const diffs: Diff[] = [];
  const lines = patch.split("\n");
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] ?? "";
    const diff = diffs.at(-1);
    if (line.startsWith("diff --git ")) {
      diffs.push({ binary: false, hunks: [] });
    } else if (line.startsWith("Binary files ")) {
      if (diff !== undefined) diff.binary = true;
    } else if (line.startsWith("@@ ")) {
      const { hunk, last } = readHunk(lines, at);
      diff?.hunks.push(hunk);
      at = last;
    }
  }
  return diffs;
}

/** The first line of a hunk says how many lines it has on each side. Exactly so many are read. */
function readHunk(
  lines: readonly string[],
  first: number,
): { hunk: DiffLine[]; last: number } {
  const head = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(
    lines[first] ?? "",
  );
  if (head === null) throw unreadable();
  let old = Number(head[1]);
  let now = Number(head[3]);
  const oldEnd = old + Number(head[2] ?? 1);
  const newEnd = now + Number(head[4] ?? 1);
  const hunk: DiffLine[] = [];
  let at = first;
  while (old < oldEnd || now < newEnd) {
    at += 1;
    const line = lines[at];
    if (line === undefined) throw unreadable();
    const text = line.slice(1);
    // Git can be told to write an empty line of context with no space before it.
    switch (line[0] ?? " ") {
      case "-":
        hunk.push({ kind: "removed", old, text });
        old += 1;
        break;
      case "+":
        hunk.push({ kind: "added", new: now, text });
        now += 1;
        break;
      case " ":
        hunk.push({ kind: "context", old, new: now, text });
        old += 1;
        now += 1;
        break;
      case "\\": // "No newline at end of file" is about the line before it.
        break;
      default:
        throw unreadable();
    }
  }
  return { hunk, last: at };
}

function unreadable(): GitFailure {
  return new GitFailure("git failed", "a diff that cannot be read");
}
