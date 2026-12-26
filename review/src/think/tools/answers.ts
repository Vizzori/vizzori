import { type RepoPath, shownPath } from "../../git/path.ts";
import type { ToolAnswer } from "./tool.ts";

export const BAD_PATH: ToolAnswer = {
  ok: false,
  text: "Give a path from the root of the repository, such as src/cli.ts.",
};

export function absent(path: RepoPath): ToolAnswer {
  return { ok: false, text: `There is no ${shownPath(path)} in this commit.` };
}
