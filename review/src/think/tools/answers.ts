import { type RepoPath, shownPath } from "../../git/path.ts";
import type { ClosedFiles } from "../../git/change/closed.ts";
import type { KeyMask } from "../../finding/clean/keys.ts";
import type { ToolAnswer } from "./tool.ts";

/** Lines of a file that the model has seen. */
export interface Reading {
  readonly path: string;
  readonly from: number;
  readonly to: number;
}

/** What the tools may open, and who hears what they were asked for. */
export interface Reach {
  readonly closed: Pick<ClosedFiles, "patterns" | "files">;
  readonly onRead: (reading: Reading) => void;
  /** All that the change did to this file has been shown. */
  readonly onDiffRead: (path: string) => void;
  readonly onClosed: (path: string) => void;
  /** For every line of a file, before anything of it is cut off. */
  readonly mask: KeyMask;
}

export const BAD_PATH: ToolAnswer = {
  ok: false,
  text: "Give a path from the root of the repository, such as src/cli.ts.",
};

/** The agent must not take it for a file that is not there. */
export function closed(
  path: RepoPath,
  { onClosed }: Pick<Reach, "onClosed">,
): ToolAnswer {
  onClosed(path);
  return {
    ok: false,
    text: `${shownPath(path)} is closed. Whoever runs this review shows it to no model, and no tool opens it. Go on without it.`,
  };
}

export function absent(path: RepoPath): ToolAnswer {
  return { ok: false, text: `There is no ${shownPath(path)} in this commit.` };
}
