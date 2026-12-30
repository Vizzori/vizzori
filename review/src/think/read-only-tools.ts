import type { ChangedFile } from "../git/change/change.ts";
import type { Snapshot } from "../git/snapshot.ts";
import { readDiffTool } from "./material/read-diff.ts";
import { listFilesTool } from "./tools/list-files.ts";
import type { Reach } from "./tools/answers.ts";
import { readFileTool } from "./tools/read-file.ts";
import { searchTool } from "./tools/search/search.ts";
import type { Tool } from "./tools/tool.ts";

/**
 * Everything a reviewer can do besides thinking. All of it reads one commit of one repository, or what
 * changed in it, and no tool takes either from the model. Nothing runs. A file that is closed stays
 * closed for all of them.
 */
export function readOnlyTools(
  snapshot: Snapshot,
  files: readonly ChangedFile[],
  reach: Reach,
): readonly Tool[] {
  return [
    readFileTool(snapshot, reach),
    searchTool(snapshot, reach),
    listFilesTool(snapshot, reach),
    readDiffTool(files, reach),
  ];
}
