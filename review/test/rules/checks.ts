import { dirname, join, posix } from "node:path";

/** One file of `src/`, with its path from there: `think/runner.ts`. */
export interface Source {
  readonly path: string;
  readonly text: string;
}

const MAX_FILES_IN_FOLDER = 5;
const NAMES_THAT_FIT_ANYTHING =
  /^(index|utils?|helpers?|common|shared|misc|part\d+)\.ts$/;
const DECLARED_NAMES_THAT_FIT_ANYTHING =
  /\b(?:class|interface|type|function|const)\s+(\w+(?:Service|Manager|Utils?|Helpers?))\b/g;

/**
 * Text, not a parser: it also sees an import inside a comment. That errs on the strict side, and
 * keeps this check free of a dependency.
 */
const IMPORTS = /\b(?:from|import)\s*["']([^"']+)["']/g;

export function structureProblems(sources: readonly Source[]): string[] {
  const problems: string[] = [];
  const filesIn = new Map<string, number>();
  for (const { path, text } of sources) {
    const folder = dirname(path);
    filesIn.set(folder, (filesIn.get(folder) ?? 0) + 1);
    if (NAMES_THAT_FIT_ANYTHING.test(posix.basename(path))) {
      problems.push(`${path}: name the file after its subject`);
    }
    for (const [, name] of text.matchAll(DECLARED_NAMES_THAT_FIT_ANYTHING)) {
      problems.push(`${path}: ${name} is a name that fits anything`);
    }
  }
  for (const [folder, count] of filesIn) {
    if (count > MAX_FILES_IN_FOLDER) {
      problems.push(
        `${folder}: ${count} files, the limit is ${MAX_FILES_IN_FOLDER}`,
      );
    }
  }
  return problems;
}

export function importProblems(
  sources: readonly Source[],
  mayImport: Readonly<Record<string, readonly string[]>>,
): string[] {
  const problems: string[] = [];
  const parts = new Set(sources.map(({ path }) => partOf(path)));
  for (const part of parts) {
    if (mayImport[part] === undefined)
      problems.push(`${part}: not in the table of parts`);
  }
  for (const part of Object.keys(mayImport)) {
    if (!parts.has(part))
      problems.push(`${part}: in the table of parts, but not in src/`);
  }
  for (const { path, text } of sources) {
    if (/\bimport\s*\(/.test(text))
      problems.push(`${path}: import() hides who uses what`);
    for (const [, target = ""] of text.matchAll(IMPORTS)) {
      if (!target.startsWith(".")) continue;
      const from = partOf(path);
      const to = partOf(posix.normalize(join(dirname(path), target)));
      if (from !== to && !mayImport[from]?.includes(to)) {
        problems.push(`${path}: ${from} may not import ${to}`);
      }
    }
  }
  return problems;
}

/** Pairs of parts that the table lets reach each other although they never may. */
export function separationProblems(
  mayImport: Readonly<Record<string, readonly string[]>>,
  neverTogether: readonly (readonly [string, string])[],
): string[] {
  return neverTogether
    .flatMap(([one, other]) => [
      { from: one, to: other },
      { from: other, to: one },
    ])
    .filter(({ from, to }) => reachable(from, mayImport).has(to))
    .map(({ from, to }) => `${from} reaches ${to}`);
}

function reachable(
  from: string,
  mayImport: Readonly<Record<string, readonly string[]>>,
): Set<string> {
  const seen = new Set<string>();
  const next = [...(mayImport[from] ?? [])];
  for (let part = next.pop(); part !== undefined; part = next.pop()) {
    if (seen.has(part)) continue;
    seen.add(part);
    next.push(...(mayImport[part] ?? []));
  }
  return seen;
}

function partOf(path: string): string {
  const [first = ""] = path.split("/");
  return first.replace(/\.ts$/, "");
}
