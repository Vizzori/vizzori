import { posix } from "node:path";

declare const checked: unique symbol;

/** A path from the root of a repository that cannot lead out of it: `src/cli.ts`. */
export type RepoPath = string & { readonly [checked]: "RepoPath" };

export function isRepoPath(text: string): text is RepoPath {
  return (
    text !== "" &&
    !text.includes("\0") &&
    text
      .split("/")
      .every((part) => part !== "" && part !== "." && part !== "..")
  );
}

/** The root of the repository, which has no name of its own. */
export const ROOT = Symbol("the root of the repository");

/** Reads a path as people write it: `./src/`, `src//a.ts` or `.` for the root. */
export function toRepoPath(text: string): RepoPath | typeof ROOT | undefined {
  if (text === "") return undefined;
  const plain = posix.normalize(text).replace(/(?<=.)\/$/, "");
  if (plain === ".") return ROOT;
  return isRepoPath(plain) ? plain : undefined;
}

/** A path for a person or a model to read. A name with a line break in it must stay on one line. */
export function shownPath(path: string): string {
  return /\p{Cc}/u.test(path) ? JSON.stringify(path) : path;
}
