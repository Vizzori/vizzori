/**
 * Which part of the program may import which. A part is a folder of `src/`, or a file that lies
 * directly in it. A part that is not named here fails the test, so a new one starts with a line
 * in this table, where a reviewer sees it.
 */
export const MAY_IMPORT: Readonly<Record<string, readonly string[]>> = {
  access: [],
  cli: ["command"],
  collect: ["access", "git", "host", "model", "reviewer", "shape"],
  command: [
    "collect",
    "finding",
    "git",
    "host",
    "model",
    "publish",
    "record",
    "replay",
    "reviewer",
    "think",
  ],
  finding: [],
  git: ["access"],
  host: ["access", "finding", "git", "shape"],
  model: ["access"],
  publish: ["finding", "host"],
  record: ["finding", "git", "model", "reviewer"],
  replay: ["finding", "git", "model", "record", "reviewer", "shape", "think"],
  reviewer: ["finding", "git", "model", "shape"],
  shape: [],
  think: ["finding", "git", "model", "record", "reviewer", "shape"],
};

/**
 * Parts that must not reach each other, in either direction, not even through a third part. The
 * part that writes to a pull request holds the key of the code host, and the part that asks the
 * model reads text a stranger wrote. For the same reason that part must not know a host at all.
 */
export const NEVER_TOGETHER: readonly (readonly [string, string])[] = [
  ["think", "publish"],
  ["think", "host"],
];
