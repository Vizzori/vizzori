import {
  isAlias,
  isMap,
  isNode,
  isScalar,
  isSeq,
  LineCounter,
  parseDocument,
  type Document,
  type Scalar,
} from "yaml";
import { CLOSED_PATHS, type WrittenLimits } from "../../../reviewer/fields.ts";
import type { Wanted, Written } from "../file.ts";

export type ClosedPathsRead =
  | { readonly ok: true; readonly paths: readonly string[] }
  /** Nothing for the line when nobody could look into the file. */
  | { readonly ok: false; readonly line: number | undefined }
  /** They count for nothing: this field asks for something that does not work yet. */
  | { readonly ok: false; readonly line: number; readonly later: string };

/** Every field there is, in each place that has some. */
const TOP: Readonly<Record<keyof Written, true>> = {
  version: true,
  language: true,
  skipLabel: true,
  branches: true,
  closedPaths: true,
  reviewers: true,
};
const OF_AN_ENTRY: Readonly<Record<keyof Wanted, true | "later">> = {
  uses: true,
  mode: true,
  model: true,
  paths: true,
  maxFindings: true,
  limits: true,
  skills: "later",
  ladder: "later",
};
const OF_LIMITS: Readonly<Record<keyof WrittenLimits, true>> = {
  usdPerRun: true,
  minutes: true,
  turns: true,
};

/**
 * The closed paths in a settings file that is refused for the value of some field. `names` are the
 * reviewers an entry can be about without saying which one it uses.
 *
 * Only a file in which every field is known says for sure which files it closes. A slip such as
 * `closedPath`, or a line that is no YAML, may stand for more of them, and must not open one to a model.
 * So this looks at what the program understood of the file, and never for words in its text.
 */
export function closedPathsIn(
  text: string,
  names: readonly string[],
): ClosedPathsRead {
  const lineCounter = new LineCounter();
  const document = parseDocument(text, { lineCounter });
  const lost = (at: number): ClosedPathsRead => ({
    ok: false,
    line: lineCounter.linePos(at).line,
  });
  // First, because it is certain what this one means, and what to do about it.
  const later = laterIn(document);
  if (later !== undefined)
    return {
      ok: false,
      line: lineCounter.linePos(later.at).line,
      later: later.field,
    };
  const unsure = [
    ...[...document.errors, ...document.warnings].map(({ pos: [at] }) => at),
    ...unknownIn(text, document, names),
  ];
  if (unsure.length > 0) return lost(Math.min(...unsure));

  const { contents } = document;
  // A file of comments only.
  if (contents === null) return { ok: true, paths: [] };
  if (!isMap(contents)) return lost(contents.range[0]);
  const field = contents.items.find(
    ({ key }) => isScalar(key) && key.value === "closedPaths",
  );
  if (field === undefined) return { ok: true, paths: [] };
  const start = startOf(field.key) ?? 0;
  const { value } = field;
  if (!isSeq(value)) return lost(start);
  const paths: string[] = [];
  for (const item of value.items) {
    const path = isScalar(item) ? item.value : undefined;
    if (typeof path !== "string" || !CLOSED_PATHS.holds([path]))
      return lost(startOf(item) ?? start);
    paths.push(path);
  }
  return { ok: true, paths };
}

const startOf = (node: unknown): number | undefined =>
  isNode(node) ? node.range?.[0] : undefined;

/**
 * The first field with a value that does not work yet. Whoever wrote it relies on it, so a review without it
 * would not be the one they asked for.
 */
function laterIn({
  contents,
}: Document.Parsed):
  { readonly at: number; readonly field: string } | undefined {
  for (const [reviewers, entries] of fieldsOf(contents)) {
    if (reviewers.value !== "reviewers") continue;
    for (const [entry, fields] of fieldsOf(entries))
      for (const [field, value] of fieldsOf(fields))
        if (isLater(field.value) && !isEmpty(value))
          return {
            at: startOf(field) ?? 0,
            field: `reviewers.${String(entry.value)}.${String(field.value)}`,
          };
  }
  return undefined;
}

const fieldsOf = (node: unknown): readonly (readonly [Scalar, unknown])[] =>
  isMap(node)
    ? node.items.flatMap(({ key, value }) =>
        isScalar(key) ? [[key, value] as const] : [],
      )
    : [];

const isLater = (name: unknown): boolean =>
  Object.entries(OF_AN_ENTRY).some(
    ([field, when]) => when === "later" && field === name,
  );

const isEmpty = (node: unknown): boolean =>
  node === null ||
  (isScalar(node) && node.value === null) ||
  (isSeq(node) && node.items.length === 0);

/** Where something stands of which nobody knows what it means. */
function unknownIn(
  text: string,
  document: Document.Parsed,
  names: readonly string[],
): readonly number[] {
  const places: number[] = [];
  /** With `\\u0050` in place of a letter, a name does not read to a person as it does to a program. */
  const hasSigns = ({ range }: Scalar): boolean =>
    text.slice(range?.[0], range?.[1]).includes("\\");
  const look = (
    node: unknown,
    /** What may stand here, and what in it. Nothing: no field at all. */
    known: ((name: string) => Known | undefined) | undefined,
  ): void => {
    // In YAML an unquoted `**` is a reference to something else.
    if (isAlias(node)) places.push(startOf(node) ?? 0);
    if (isSeq(node)) for (const item of node.items) look(item, undefined);
    if (!isMap(node)) return;
    for (const { key, value } of node.items) {
      const inside =
        isScalar(key) && typeof key.value === "string" && !hasSigns(key)
          ? known?.(key.value)
          : undefined;
      if (inside === undefined) places.push(startOf(key) ?? startOf(node) ?? 0);
      else look(value, inside.fields);
    }
  };
  const limits = (name: string) =>
    Object.hasOwn(OF_LIMITS, name) ? NO_FIELDS : undefined;
  const entry = (name: string) =>
    name === "limits"
      ? { fields: limits }
      : Object.hasOwn(OF_AN_ENTRY, name)
        ? NO_FIELDS
        : undefined;
  const entriesOf = (reviewers: unknown) => (name: string) =>
    names.includes(name) || saysWhatItUses(reviewers, name)
      ? { fields: entry }
      : undefined;
  look(document.contents, (name) =>
    name === "reviewers"
      ? { fields: entriesOf(document.get(name)) }
      : Object.hasOwn(TOP, name)
        ? NO_FIELDS
        : undefined,
  );
  return places;
}

interface Known {
  readonly fields: ((name: string) => Known | undefined) | undefined;
}

const NO_FIELDS: Known = { fields: undefined };

const saysWhatItUses = (reviewers: unknown, name: string): boolean =>
  isMap(reviewers) && reviewers.hasIn([name, "uses"]);
