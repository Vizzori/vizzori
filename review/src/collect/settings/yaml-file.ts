import {
  isMap,
  isNode,
  isScalar,
  LineCounter,
  parseDocument,
  visit,
  type Document,
} from "yaml";
import { nearest } from "../../shape/near.ts";
import {
  describe,
  fits,
  mistakeIn,
  type Mistake,
  type Shape,
} from "../../shape/shape.ts";

export interface Mistaken {
  readonly ok: false;
  readonly line: number;
  readonly problem: string;
}

/**
 * Everything in the file is understood, or nothing of it is used. A mistake is named by its line and
 * its field, never by its value: whoever wrote a key there would find it in a pull request.
 */
export function readYaml<T>(
  text: string,
  shape: Shape<T>,
  /** For what one field alone cannot tell. */
  alsoWrong: (value: T) => Mistake | undefined = () => undefined,
): { readonly ok: true; readonly value: T } | Mistaken {
  const lineCounter = new LineCounter();
  const document = parseDocument(text, { lineCounter });
  const refused = (at: number, problem: string): Mistaken => ({
    ok: false,
    line: lineCounter.linePos(at).line,
    problem,
  });
  const alias = firstAlias(document);
  if (alias !== undefined) return refused(alias, NEEDS_QUOTES);
  const [broken] = [...document.errors, ...document.warnings];
  if (broken !== undefined)
    return refused(
      broken.pos[0],
      broken.code === "TAG_RESOLVE_FAILED"
        ? NEEDS_QUOTES
        : // Its message would quote the file. The code says as much, such as DUPLICATE_KEY.
          `it is no YAML: ${broken.code.toLowerCase().replaceAll("_", " ")}`,
    );

  // A file of comments only asks for nothing.
  const written: unknown = document.toJS() ?? {};
  const fine = fits(written, shape);
  const other = fine ? alsoWrong(written) : undefined;
  if (fine && other === undefined) return { ok: true, value: written };
  const mistake = other ??
    mistakeIn(written, shape) ?? {
      path: [],
      called: undefined,
    };
  return refused(
    startOf(document, mistake.path),
    `${describe(mistake)}${whatThereIs(mistake)}`,
  );
}

/** For whoever slipped, or has a field of another release. */
function whatThereIs({ path, known }: Mistake): string {
  if (known === undefined) return "";
  const meant = nearest(path.at(-1) ?? "", known);
  return meant === undefined
    ? `. There are only ${known.join(", ")}`
    : `. Did you mean ${meant}?`;
}

/** In YAML an unquoted `!src/**` is a type, and `**` is a reference to something named `*`. */
const NEEDS_QUOTES = "a value that begins with ! or * needs quotes";

function firstAlias(document: Document.Parsed): number | undefined {
  let at: number | undefined;
  visit(document, {
    Alias(_key, { range }) {
      at = range?.[0] ?? 0;
      return visit.BREAK;
    },
  });
  return at;
}

/** Where the last field on this way stands, as far as the way goes. */
function startOf(document: Document.Parsed, path: readonly string[]): number {
  let node: unknown = document.contents;
  let start = document.contents?.range[0] ?? 0;
  for (const name of path) {
    if (!isMap(node)) break;
    const field = node.items.find(
      ({ key }) => isScalar(key) && String(key.value) === name,
    );
    if (field === undefined) break;
    start = (isNode(field.key) ? field.key.range?.[0] : undefined) ?? start;
    node = field.value;
  }
  return start;
}
