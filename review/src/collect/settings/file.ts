import {
  isMap,
  isNode,
  isScalar,
  LineCounter,
  parseDocument,
  visit,
  type Document,
} from "yaml";
import {
  LIMITS,
  MODE,
  MODEL,
  NOT_YET,
  PATHS,
  type WrittenLimits,
} from "../../reviewer/fields.ts";
import {
  describe,
  fits,
  maybe,
  mistakeIn,
  objectOf,
  WHOLE_NUMBER,
  type Shape,
} from "../../shape/shape.ts";
import {
  WISHES,
  wishesOf,
  type Wishes,
  type Written as WrittenWishes,
} from "./repository/wishes.ts";

export const SETTINGS_FILE = ".vizzori/review.yaml";

/** What a repository asks for. A field it does not name stays as the release has it. */
export interface Wanted {
  readonly mode: "on" | "off" | undefined;
  readonly model: string | undefined;
  readonly paths: readonly string[] | undefined;
  readonly maxFindings: number | undefined;
  readonly limits: Partial<WrittenLimits> | undefined;
  readonly skills: unknown;
  readonly ladder: unknown;
}

type ReadSettings =
  | {
      readonly ok: true;
      readonly wanted: Partial<Wanted>;
      readonly wishes: Wishes;
    }
  | { readonly ok: false; readonly line: number; readonly problem: string };

interface Written extends WrittenWishes {
  readonly version: 1 | undefined;
  readonly reviewers: { readonly bugs: Wanted | undefined } | undefined;
}

const WRITTEN: Shape<Written> = {
  ...WISHES,
  version: maybe({
    called: "1",
    holds: (value): value is 1 => value === 1,
  }),
  reviewers: maybe(
    objectOf({
      bugs: maybe(
        objectOf<Wanted>({
          mode: maybe(MODE),
          model: maybe(MODEL),
          paths: maybe(PATHS),
          maxFindings: maybe(WHOLE_NUMBER),
          limits: maybe(
            objectOf<Partial<WrittenLimits>>({
              usdPerRun: maybe(LIMITS.usdPerRun),
              minutes: maybe(LIMITS.minutes),
              turns: maybe(LIMITS.turns),
            }),
          ),
          skills: NOT_YET,
          ladder: NOT_YET,
        }),
      ),
    }),
  ),
};

/**
 * Everything in the file is understood, or nothing of it is used. A mistake is named by its line and
 * its field, never by its value: whoever wrote a key there would find it in a pull request.
 */
export function readSettingsFile(text: string): ReadSettings {
  const lineCounter = new LineCounter();
  const document = parseDocument(text, { lineCounter });
  const refused = (at: number, problem: string): ReadSettings => ({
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
  if (fits(written, WRITTEN))
    return {
      ok: true,
      wanted: written.reviewers?.bugs ?? {},
      wishes: wishesOf(written),
    };
  const mistake = mistakeIn(written, WRITTEN) ?? {
    path: [],
    called: undefined,
  };
  return refused(startOf(document, mistake.path), describe(mistake));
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
