/**
 * Which part of the program may import which. A part is a folder of `src/`, or a file that lies
 * directly in it. A part that is not named here fails the test, so a new one starts with a line
 * in this table, where a reviewer sees it.
 */
export const MAY_IMPORT: Readonly<Record<string, readonly string[]>> = {
  cli: ["command"],
  command: ["finding", "git", "model", "record", "replay", "reviewer", "think"],
  finding: [],
  git: [],
  model: [],
  record: ["finding", "git", "model", "reviewer"],
  replay: ["finding", "git", "model", "record", "reviewer", "shape", "think"],
  reviewer: ["finding", "model", "shape"],
  shape: [],
  think: ["finding", "git", "model", "record", "reviewer", "shape"],
};

/**
 * Parts that must not reach each other, in either direction, not even through a third part. The
 * part that writes to a pull request holds the key of the code host, and the part that asks the
 * model reads text a stranger wrote.
 */
export const NEVER_TOGETHER: readonly (readonly [string, string])[] = [
  ["think", "publish"],
];
