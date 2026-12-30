import {
  isMap,
  isNode,
  isScalar,
  isSeq,
  LineCounter,
  parseDocument,
  visit,
  type Pair,
  type YAMLSeq,
} from "yaml";
import { CLOSED_PATHS } from "../../../reviewer/fields.ts";

export type ClosedPathsRead =
  | { readonly ok: true; readonly paths: readonly string[] }
  /** Nothing for the line when nobody could look into the file. */
  | { readonly ok: false; readonly line: number | undefined };

/** However somebody spells it, and wherever it stands. */
const MENTIONED = /clos\w{0,4}[\s_-]{0,3}path/gi;

/**
 * The closed paths in a settings file that is refused for whatever reason. A mistake in another line
 * must not open a file to a model, so this finds them, or says that it cannot be sure to have all of
 * them. A pattern with `!` would open something. Nobody may do that, so it closes nothing either.
 */
export function closedPathsIn(text: string): ClosedPathsRead {
  const lineCounter = new LineCounter();
  const document = parseDocument(text, { lineCounter });
  const lost = (at: number): ClosedPathsRead => ({
    ok: false,
    line: lineCounter.linePos(at).line,
  });
  // A comment closes nothing. In its place come spaces, so that all else stays where it is.
  const mentions = [
    ...text
      .replace(/^[ \t]*#.*$/gm, (line) => " ".repeat(line.length))
      .matchAll(MENTIONED),
  ].map(({ index }) => index);
  const [first] = mentions;
  if (first === undefined) return { ok: true, paths: [] };

  const { contents, errors, warnings } = document;
  const field = isMap(contents)
    ? contents.items.find(
        ({ key }) => isScalar(key) && key.value === "closedPaths",
      )
    : undefined;
  const start = field === undefined ? undefined : startOf(field);
  if (field === undefined || start === undefined) return lost(first);
  const end = endOf(text, start);
  // Such as the same field a second time, or one below a reviewer, where it means nothing.
  const other = mentions.find((at) => at < start || at >= end);
  if (other !== undefined) return lost(other);
  const broken = [...errors, ...warnings].find(
    ({ pos: [from, to] }) => to >= start && from <= end,
  );
  if (broken !== undefined) return lost(Math.max(broken.pos[0], start));

  const { value } = field;
  if (!isSeq(value)) return lost(start);
  const alias = aliasIn(value);
  if (alias !== undefined) return lost(alias);
  // Without its end, what comes after it may belong to it.
  if (value.flow === true && text[(value.range?.[1] ?? 0) - 1] !== "]")
    return lost(start);
  const paths: string[] = [];
  for (const item of value.items) {
    const path = isScalar(item) ? item.value : undefined;
    if (typeof path === "string" && path.startsWith("!")) continue;
    if (typeof path !== "string" || !CLOSED_PATHS.holds([path]))
      return lost((isNode(item) ? item.range?.[0] : undefined) ?? start);
    paths.push(path);
  }
  return { ok: true, paths };
}

const startOf = ({ key }: Pair): number | undefined =>
  isNode(key) ? key.range?.[0] : undefined;

/** Where the next field of the file begins, whatever a broken line made of the text before it. */
function endOf(text: string, start: number): number {
  const next = /\n(?=[^\s#\-\]},])/g;
  next.lastIndex = start;
  return next.exec(text)?.index ?? text.length;
}

/** In YAML an unquoted `**` is a reference to something else. */
function aliasIn(list: YAMLSeq): number | undefined {
  let at: number | undefined;
  visit(list, {
    Alias(_key, { range }) {
      at = range?.[0] ?? 0;
      return visit.BREAK;
    },
  });
  return at;
}
