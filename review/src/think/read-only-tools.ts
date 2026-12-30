import type { Snapshot } from "../git/snapshot.ts";
import { listFilesTool } from "./tools/list-files.ts";
import type { Reach } from "./tools/answers.ts";
import { readFileTool } from "./tools/read-file.ts";
import { searchTool } from "./tools/search.ts";
import type { Tool } from "./tools/tool.ts";

/**
 * Everything a reviewer can do besides thinking. All of it reads one commit of one repository, and
 * no tool takes either from the model. Nothing runs. A file that is closed stays closed for all of them.
 */
export function readOnlyTools(
  snapshot: Snapshot,
  reach: Reach,
): readonly Tool[] {
  return [
    readFileTool(snapshot, reach),
    searchTool(snapshot, reach),
    listFilesTool(snapshot, reach),
  ];
}
