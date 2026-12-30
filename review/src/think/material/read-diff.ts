import type { ChangedFile } from "../../git/change/change.ts";
import { ROOT, shownPath, toRepoPath } from "../../git/path.ts";
import { BAD_PATH, closed, type Reach } from "../tools/answers.ts";
import { defineTool, type Tool, type ToolAnswer } from "../tools/tool.ts";
import { heading, partsOf } from "./change-text.ts";

/**
 * Shows the diff of a file that is too long for the text of the change. Without it nobody sees what such
 * a change removed: the other tools know only the commit under review.
 */
export function readDiffTool(
  files: readonly ChangedFile[],
  reach: Reach,
): Tool {
  /** Which parts of each file the agent has seen. */
  const seen = new Map<string, Set<number>>();
  return defineTool(
    {
      name: "read_diff",
      description:
        "Shows what the change did to one file, in the form of the change itself. A long diff comes in parts, and each says how many there are.",
      fields: {
        path: {
          type: "string",
          description: "The file, as its heading in the change names it",
          required: true,
        },
        part: {
          type: "integer",
          description: "Which part, from 1 on. Default: 1",
        },
      },
    },
    async (input) => {
      const path = toRepoPath(input.path);
      if (path === undefined || path === ROOT) return BAD_PATH;
      const file = files.find((one) => one.path === path);
      if (file === undefined)
        return reach.closed.files.has(path)
          ? closed(path, reach)
          : no(
              `${shownPath(path)} is no file of the change that you can read.`,
            );
      const parts = partsOf(file, reach.mask);
      const { part = 1 } = input;
      const text = parts[part - 1];
      if (text === undefined)
        return no(
          `The diff of ${shownPath(path)} has ${parts.length} parts. Part ${part} is not there.`,
        );
      return {
        ok: true,
        onShown: () => {
          const own = seen.get(path) ?? new Set();
          seen.set(path, own.add(part));
          if (own.size === parts.length) reach.onDiffRead(path);
        },
        text: `${heading(file, reach.mask)}, part ${part} of ${parts.length}\n\n${text}`,
      };
    },
  );
}

const no = (text: string): ToolAnswer => ({ ok: false, text });
