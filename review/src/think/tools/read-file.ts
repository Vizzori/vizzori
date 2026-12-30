import { isUtf8 } from "node:buffer";
import { ROOT, shownPath, toRepoPath } from "../../git/path.ts";
import { findEntry, readObject, type Snapshot } from "../../git/snapshot.ts";
import {
  defineTool,
  MAX_LINE_LENGTH,
  shorten,
  type Tool,
  type ToolAnswer,
} from "./tool.ts";
import {
  absent,
  BAD_PATH,
  closed,
  type Reach,
  type Reading,
} from "./answers.ts";

const MAX_FILE_BYTES = 5_000_000;
const MAX_LINES = 1_000;
const MAX_CHARACTERS = 60_000;

export function readFileTool(snapshot: Snapshot, reach: Reach): Tool {
  return defineTool(
    {
      name: "read_file",
      description: `Reads a text file of the repository, with line numbers. It shows at most ${MAX_LINES} lines at once and says how many there are.`,
      fields: {
        path: {
          type: "string",
          description:
            "The path from the root of the repository, such as src/cli.ts",
          required: true,
        },
        from_line: {
          type: "integer",
          description: "The first line to show. Default: 1",
        },
        to_line: {
          type: "integer",
          description: "The last line to show. Default: the last one",
        },
      },
    },
    async (input, signal) => {
      const path = toRepoPath(input.path);
      if (path === undefined || path === ROOT) return BAD_PATH;
      if (reach.closed.files.has(path)) return closed(path, reach);
      const entry = await findEntry(snapshot, path, signal);
      if (entry === undefined) return absent(path);
      const name = reach.mask.keep(shownPath(path));
      switch (entry.kind) {
        case "folder":
          return no(
            `${name} is a folder. Use list_files to see what is in it.`,
          );
        case "submodule":
          return no(
            `${name} is a submodule. Its files are in another repository and cannot be read.`,
          );
        case "link": {
          const content = await readObject(snapshot, entry, signal);
          const target = reach.mask.hide(content.toString("utf8"), { path });
          return yes(
            `${name} is a symbolic link. It is not followed. Its target:\n${shorten(target, MAX_LINE_LENGTH)}`,
          );
        }
        case "file": {
          if (entry.bytes > MAX_FILE_BYTES) {
            return no(`${name} has ${entry.bytes} bytes, too many to read.`);
          }
          const content = await readObject(snapshot, entry, signal);
          if (content.includes(0)) {
            return no(
              `${name} is a binary file of ${entry.bytes} bytes. It is not shown.`,
            );
          }
          const { from_line: from = 1, to_line: to = Infinity } = input;
          const text = reach.mask.hide(content.toString("utf8"), { path });
          const known = isUtf8(content)
            ? name
            : `${name}, which is not UTF-8: where \uFFFD stands, a character cannot be read`;
          const shown = showLines(known, text, { from, to });
          const { answer, lines } = shown;
          return lines === undefined
            ? answer
            : { ...answer, onShown: () => reach.onRead({ path, ...lines }) };
        }
      }
    },
  );
}

function showLines(
  name: string,
  text: string,
  { from, to }: { readonly from: number; readonly to: number },
): {
  readonly answer: ToolAnswer;
  readonly lines?: Omit<Reading, "path">;
} {
  if (text === "") return { answer: yes(`${name} is empty.`) };
  const lines = text.replace(/\n$/, "").split("\n");
  const first = Math.max(from, 1);
  if (first > lines.length || to < first) {
    const until = to === Infinity ? "the end" : to;
    return {
      answer: no(
        `${name} has ${lines.length} lines. Lines ${from} to ${until} are not there.`,
      ),
    };
  }
  const shown: string[] = [];
  let room = MAX_CHARACTERS;
  for (const line of lines.slice(
    first - 1,
    Math.min(to, first - 1 + MAX_LINES),
  )) {
    const numbered = `${first + shown.length}\t${shorten(line.replace(/\r$/, ""), MAX_LINE_LENGTH)}`;
    room -= numbered.length;
    if (room < 0) break;
    shown.push(numbered);
  }
  const last = first + shown.length - 1;
  const head = `${name}, lines ${first}-${last} of ${lines.length}`;
  return {
    answer: yes([head, ...shown].join("\n")),
    lines: { from: first, to: last },
  };
}

const yes = (text: string): ToolAnswer => ({ ok: true, text });
const no = (text: string): ToolAnswer => ({ ok: false, text });
