import { readFile } from "node:fs/promises";
import {
  isModelName,
  modelTable,
  type ModelTable,
  type Price,
} from "../../model/prices.ts";
import {
  definitionNames,
  readDefinition,
  type ReviewerDefinition,
} from "../../reviewer/definition.ts";
import { CLOSED_PATHS } from "../../reviewer/fields.ts";
import type { Release } from "../../reviewer/release.ts";
import { RELEASE } from "../../reviewer/reviewer.ts";
import {
  mapOf,
  maybe,
  objectOf,
  TEXT,
  type Check,
  type Mistake,
  type Shape,
} from "../../shape/shape.ts";
import {
  entriesWith,
  VERSION,
  withoutDefinition,
  type Entries,
  type Known,
} from "./file.ts";
import { withEntries } from "./merge.ts";
import { readYaml, type Mistaken } from "./yaml-file.ts";

/** What whoever runs vizzori may write. A field that is not there stays as the release has it. */
interface Written<Reviewers = unknown> {
  readonly version: 1 | undefined;
  /** The only models that get anything, and their prices. */
  readonly models: Readonly<Record<string, Price>> | undefined;
  readonly aliases: Readonly<Record<string, string>> | undefined;
  /** Patterns of files that no model may see. Everybody can only add to those of the release. */
  readonly closedPaths: readonly string[] | undefined;
  /** The ones every repository has. A repository can change each of them, and add others. */
  readonly reviewers: Reviewers | undefined;
}

/** In dollars for a million tokens, as a provider writes it. A price of ours is a whole number. */
const DOLLARS: Check<number> = {
  called: "a number of dollars, with at most three digits after the point",
  holds: (value): value is number =>
    typeof value === "number" &&
    value >= 0 &&
    Math.abs(value * 1_000 - Math.round(value * 1_000)) < 1e-6 &&
    Number.isSafeInteger(Math.round(value * 1_000)),
};

const MODEL_NAME: Check<string> = {
  called: "a model with its provider, such as anthropic/claude-opus-5-5",
  holds: (value): value is string =>
    typeof value === "string" && isModelName(value),
};

const PRICE = objectOf<Price>({
  input: DOLLARS,
  cacheWrite: DOLLARS,
  cacheRead: DOLLARS,
  output: DOLLARS,
});

const writtenWith = <T>(reviewers: Check<T>): Shape<Written<T>> => ({
  version: VERSION,
  models: maybe(mapOf(MODEL_NAME, PRICE)),
  aliases: maybe(mapOf(TEXT, MODEL_NAME)),
  closedPaths: maybe(CLOSED_PATHS),
  reviewers: maybe(reviewers),
});

/** An entry is checked against the models of the same file, so they are read first. */
const LATER: Check<unknown> = {
  called: "reviewers",
  holds: (value): value is unknown => value !== undefined,
};

const OWN_FILE = new URL("../../../service.yaml", import.meta.url);

export type ReadRelease =
  | { readonly ok: true; readonly release: Release }
  | { readonly ok: false; readonly problem: string };

/**
 * The reviewers and the models of this release. `file` is what whoever runs vizzori has set instead,
 * if anything. A mistake in it stops every review: who may get the code must not be guessed.
 */
export async function readRelease(
  file: string | undefined,
): Promise<ReadRelease> {
  const own = await readSettings("service.yaml", OWN_FILE);
  if (!own.ok) return own;
  const set = file === undefined ? own : await readSettings(file, file);
  if (!set.ok) return set;
  const written = { ...own.value, ...given(set.value) };
  const models = tableOf(written);
  if (typeof models === "string")
    return { ok: false, problem: `${file ?? "service.yaml"}: ${models}` };

  const [ours = [], more = []] = [own, set].map(
    ({ value }) => value.closedPaths,
  );
  const closedPaths = [...new Set([...ours, ...more])];
  const definitions = new Map<string, ReviewerDefinition>();
  for (const name of await definitionNames()) {
    const read = await readDefinition(name, { models, closedPaths });
    if (!read.ok)
      return {
        ok: false,
        problem: `the reviewer cannot be read: ${read.problem}`,
      };
    definitions.set(name, read.definition);
  }
  const from = set.value.reviewers === undefined ? own : set;
  const entries = readEntries(from.text, { definitions, models });
  if (!entries.ok) return refused(from.name, entries);
  const reviewers = withEntries(
    { reviewers: [], definitions, models },
    { entries: entries.value.reviewers ?? {} },
    { from: "service settings" },
  ).map(({ definition, sources }) => ({
    definition,
    sources: {
      ...sources,
      closedPaths: closedPaths.map((path) =>
        ours.includes(path) ? RELEASE : { from: "service settings" as const },
      ),
    },
  }));
  return reviewers.length === 0
    ? { ok: false, problem: `${from.name}: it names no reviewer` }
    : { ok: true, release: { definitions, reviewers, models } };
}

async function readSettings(
  name: string,
  file: string | URL,
): Promise<
  | {
      readonly ok: true;
      readonly name: string;
      readonly text: string;
      readonly value: Written;
    }
  | { readonly ok: false; readonly problem: string }
> {
  const text = await readFile(file, "utf8").catch(() => undefined);
  if (text === undefined)
    return { ok: false, problem: `${name}: it cannot be read` };
  const read = readYaml(text, writtenWith(LATER));
  return read.ok
    ? { ok: true, name, text, value: read.value }
    : refused(name, read);
}

const readEntries = (text: string, known: Known) =>
  readYaml(text, writtenWith(entriesWith(known)), ({ reviewers = {} }) => {
    const names = [...known.definitions.keys()];
    return withoutDefinition(reviewers, names) ?? widerThanAll(reviewers);
  });

/**
 * For git a pattern without `!` comes on top of others, so one of a repository would open again what
 * this one closed.
 */
function widerThanAll(entries: Entries): Mistake | undefined {
  const wide = Object.entries(entries).find(([, { paths = [] }]) =>
    paths.some((path) => !path.startsWith("!")),
  );
  return wide === undefined
    ? undefined
    : {
        path: ["reviewers", wide[0], "paths"],
        called: "a list of patterns that begin with !",
      };
}

const refused = (
  name: string,
  { line, problem }: Mistaken,
): { readonly ok: false; readonly problem: string } => ({
  ok: false,
  problem: `the settings of the service cannot be used.\n${name}, line ${line}: ${problem}`,
});

const given = (written: Written): Partial<Written> =>
  Object.fromEntries(
    Object.entries(written).filter(([, value]) => value !== undefined),
  );

/** The table, or what is wrong with it. */
function tableOf({ models = {}, aliases = {} }: Written): ModelTable | string {
  const lost = Object.entries(aliases).find(
    ([, model]) => !Object.hasOwn(models, model),
  );
  if (lost !== undefined)
    return `aliases.${lost[0]} stands for a model that is not one of the allowed ones`;
  return modelTable(
    Object.fromEntries(
      Object.entries(models).map(([name, price]) => [name, wholeOf(price)]),
    ),
    aliases,
  );
}

function wholeOf({ input, cacheWrite, cacheRead, output }: Price): Price {
  const whole = (dollars: number): number => Math.round(dollars * 1_000);
  return {
    input: whole(input),
    cacheWrite: whole(cacheWrite),
    cacheRead: whole(cacheRead),
    output: whole(output),
  };
}
