import type { Snapshot } from "../git/snapshot.ts";
import { listFilesTool } from "./tools/list-files.ts";
import { readFileTool, type Reading } from "./tools/read-file.ts";
import { searchTool } from "./tools/search.ts";
import type { Tool } from "./tools/tool.ts";

/**
 * Everything a reviewer can do besides thinking. All of it reads one commit of one repository, and
 * no tool takes either from the model. Nothing runs. `onRead` hears which lines of a file were read.
 */
export function readOnlyTools(
  snapshot: Snapshot,
  onRead: (reading: Reading) => void,
): readonly Tool[] {
  return [
    readFileTool(snapshot, onRead),
    searchTool(snapshot),
    listFilesTool(snapshot),
  ];
}
