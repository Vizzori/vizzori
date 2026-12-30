import { ROOT, shownPath, toRepoPath } from "../../git/path.ts";
import {
  type Entry,
  findEntry,
  listFolder,
  type Snapshot,
} from "../../git/snapshot.ts";
import { absent, BAD_PATH, type Reach } from "./answers.ts";
import { defineTool, type Tool } from "./tool.ts";

const MAX_ENTRIES = 500;

export function listFilesTool(
  snapshot: Snapshot,
  { closed }: Pick<Reach, "closed">,
): Tool {
  return defineTool(
    {
      name: "list_files",
      description: `Lists what is in a folder of the repository. It shows the first ${MAX_ENTRIES} entries.`,
      fields: {
        path: {
          type: "string",
          description: "The folder. Default: the root of the repository",
        },
        recursive: {
          type: "boolean",
          description:
            "true to list every file below the folder. Default: false",
        },
      },
    },
    async (input, signal) => {
      const path = toRepoPath(input.path ?? ".");
      if (path === undefined) return BAD_PATH;
      if (path !== ROOT) {
        const entry = await findEntry(snapshot, path, signal);
        if (entry === undefined) return absent(path);
        if (entry.kind !== "folder") {
          return { ok: false, text: `${shownPath(path)} is not a folder.` };
        }
      }
      const folder = {
        path: path === ROOT ? undefined : path,
        recursive: input.recursive ?? false,
      };
      const { entries, cut } = await listFolder(snapshot, folder, signal);
      if (entries.length === 0)
        return { ok: true, text: "The repository has no files." };
      const lines = entries
        .slice(0, MAX_ENTRIES)
        .map((entry) =>
          closed.files.has(entry.path)
            ? `${shownPath(entry.path)} (closed, no tool opens it)`
            : describe(entry),
        );
      if (cut || entries.length > MAX_ENTRIES)
        lines.push("There are more. Give a deeper path.");
      return { ok: true, text: lines.join("\n") };
    },
  );
}

function describe(entry: Entry): string {
  const name = shownPath(entry.path);
  switch (entry.kind) {
    case "folder":
      return `${name}/`;
    case "file":
      return `${name} (${entry.bytes} bytes)`;
    case "link":
      return `${name} (symbolic link, not followed)`;
    case "submodule":
      return `${name} (submodule, in another repository)`;
  }
}
