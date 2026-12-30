/**
 * Which part of the program may import which. A part is a folder of `src/`, or a file that lies
 * directly in it. A part that is not named here fails the test, so a new one starts with a line
 * in this table, where a reviewer sees it.
 */
export const MAY_IMPORT: Readonly<Record<string, readonly string[]>> = {
  access: [],
  cli: ["access", "command"],
  code: ["host"],
  collect: ["access", "code", "git", "host", "model", "reviewer", "shape"],
  command: [
    "access",
    "code",
    "collect",
    "finding",
    "git",
    "host",
    "model",
    "pause",
    "publish",
    "record",
    "replay",
    "reviewer",
    "shape",
    "stage",
    "think",
  ],
  decider: ["finding", "flow"],
  finding: ["git"],
  flow: [],
  git: ["access"],
  host: ["access", "finding", "git", "pause", "shape"],
  journal: ["access", "flow", "shape"],
  model: ["access", "pause"],
  pause: ["access", "shape"],
  publish: ["access", "code", "finding", "git", "host", "record", "shape"],
  record: ["finding", "git", "model", "reviewer", "shape"],
  replay: ["finding", "git", "model", "record", "reviewer", "shape", "think"],
  reviewer: ["finding", "git", "model", "shape"],
  shape: [],
  stage: ["access", "pause"],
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
