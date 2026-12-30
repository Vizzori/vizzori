import { ROOT, shownPath, toRepoPath } from "../../git/path.ts";
import {
  type Entry,
  findEntry,
  listFolder,
  type Snapshot,
} from "../../git/snapshot.ts";
import type { KeyMask } from "../../finding/clean/keys.ts";
import { closing } from "../../git/change/patterns.ts";
import { absent, BAD_PATH, closed, type Reach } from "./answers.ts";
import { defineTool, type Tool } from "./tool.ts";

const MAX_ENTRIES = 500;

export function listFilesTool(
  snapshot: Snapshot,
  reach: Pick<Reach, "closed" | "onClosed" | "mask">,
): Tool {
  const matches = closing(reach.closed.patterns);
  const isClosed = (path: string): boolean =>
    reach.closed.files.has(path) || matches(path);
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
        if (isClosed(path)) return closed(path, reach);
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
      // A name can tell as much as a file, such as the one of a customer.
      const open = entries.filter((entry) => !isClosed(entry.path));
      const lines = open
        .slice(0, MAX_ENTRIES)
        .map((entry) => describe(entry, reach.mask));
      if (cut || open.length > MAX_ENTRIES)
        lines.push("There are more. Give a deeper path.");
      if (open.length < entries.length)
        lines.push(
          `Not named here, because no tool opens it: ${entries.length - open.length} closed.`,
        );
      return { ok: true, text: lines.join("\n") };
    },
  );
}

function describe(entry: Entry, mask: KeyMask): string {
  const name = mask.keep(shownPath(entry.path));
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
