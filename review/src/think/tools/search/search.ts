import {
  type RepoPath,
  ROOT,
  shownPath,
  toRepoPath,
} from "../../../git/path.ts";
import { searchText } from "../../../git/search.ts";
import { findEntry, type Snapshot } from "../../../git/snapshot.ts";
import { foundLines } from "./found-lines.ts";
import { absent, BAD_PATH, closed, type Reach } from "../answers.ts";
import { defineTool, shorten, type Tool } from "../tool.ts";

const MAX_MATCHES = 100;
const MAX_LINE_LENGTH = 300;

export function searchTool(snapshot: Snapshot, reach: Reach): Tool {
  /** Nothing found there does not mean that nothing is there. */
  const notSearched = (under: RepoPath | undefined): readonly string[] => {
    const inside = [...reach.closed.files].filter(
      (path) => under === undefined || path.startsWith(`${under}/`),
    ).length;
    return inside === 0
      ? []
      : [
          `${inside} closed ${inside === 1 ? "file was" : "files were"} not searched. No tool opens ${inside === 1 ? "it" : "them"}.`,
        ];
  };
  return defineTool(
    {
      name: "search",
      description: `Finds the lines that contain a text, in every text file of the repository or below a path. Capital and small letters differ. It shows the first ${MAX_MATCHES} matches. Binary files are passed over.`,
      fields: {
        pattern: {
          type: "string",
          description: "The text to find, on one line",
          required: true,
        },
        regex: {
          type: "boolean",
          description:
            "true if the pattern is a POSIX extended regular expression. Default: false, the text as it is",
        },
        path: {
          type: "string",
          description: "A file or a folder to search in. Default: all",
        },
      },
    },
    async (input, signal) => {
      const { pattern, regex = false } = input;
      if (pattern === "") return { ok: false, text: "The pattern is empty." };
      if (/[\n\0]/.test(pattern)) {
        return { ok: false, text: "The pattern must be one line of text." };
      }
      let under: RepoPath | undefined;
      if (input.path !== undefined) {
        const path = toRepoPath(input.path);
        if (path === undefined) return BAD_PATH;
        if (path !== ROOT) {
          if (reach.closed.files.has(path)) return closed(path, reach);
          if ((await findEntry(snapshot, path, signal)) === undefined)
            return absent(path);
          under = path;
        }
      }
      const found = await searchText(
        snapshot,
        { pattern, regex, under, closed: reach.closed },
        signal,
      );
      switch (found.kind) {
        case "bad pattern":
          return {
            ok: false,
            text: "The pattern is not a valid extended regular expression.",
          };
        case "too slow":
          return {
            ok: false,
            text: "The search took too long. Give a path or a simpler pattern.",
          };
        case "matches": {
          if (found.matches.length === 0 && !found.cut)
            return {
              ok: true,
              text: ["Nothing found.", ...notSearched(under)].join("\n"),
            };
          const matches = found.matches.slice(0, MAX_MATCHES);
          const texts = await foundLines(snapshot, matches, reach.mask, signal);
          const lines = matches.map(
            ({ path, line }, at) =>
              `${reach.mask.keep(shownPath(path))}:${line}: ${shorten(texts[at] ?? "", MAX_LINE_LENGTH)}`,
          );
          if (found.cut || found.matches.length > MAX_MATCHES) {
            lines.push(
              "There are more matches. Narrow the pattern or give a path.",
            );
          }
          lines.push(...notSearched(under));
          return { ok: true, text: lines.join("\n") };
        }
      }
    },
  );
}
