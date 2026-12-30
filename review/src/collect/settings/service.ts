import { readFile } from "node:fs/promises";
import {
  isModelName,
  modelTable,
  type ModelTable,
  type Price,
} from "../../model/prices.ts";
import { readDefinition } from "../../reviewer/definition.ts";
import type { Release } from "../../reviewer/release.ts";
import {
  mapOf,
  maybe,
  objectOf,
  TEXT,
  type Check,
  type Shape,
} from "../../shape/shape.ts";
import { VERSION } from "./file.ts";
import { readYaml, type Mistaken } from "./yaml-file.ts";

/** What whoever runs vizzori may write. A field that is not there stays as the release has it. */
interface Written {
  readonly version: 1 | undefined;
  readonly models: Readonly<Record<string, Price>> | undefined;
  readonly aliases: Readonly<Record<string, string>> | undefined;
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

const WRITTEN: Shape<Written> = {
  version: VERSION,
  models: maybe(
    mapOf(
      MODEL_NAME,
      objectOf<Price>({
        input: DOLLARS,
        cacheWrite: DOLLARS,
        cacheRead: DOLLARS,
        output: DOLLARS,
      }),
    ),
  ),
  aliases: maybe(mapOf(TEXT, MODEL_NAME)),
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
  const own = readServiceFile(await readFile(OWN_FILE, "utf8"));
  if (!own.ok) return refused("service.yaml", own);
  let models = own.value;
  if (file !== undefined) {
    const text = await readFile(file, "utf8").catch(() => undefined);
    if (text === undefined)
      return { ok: false, problem: `${file}: it cannot be read` };
    const set = readServiceFile(text);
    if (!set.ok) return refused(file, set);
    models = { ...own.value, ...given(set.value) };
  }
  const table = tableOf(models);
  if (typeof table === "string")
    return { ok: false, problem: `${file ?? "service.yaml"}: ${table}` };
  const read = await readDefinition("bugs", table);
  return read.ok
    ? { ok: true, release: { definition: read.definition, models: table } }
    : { ok: false, problem: `the reviewer cannot be read: ${read.problem}` };
}

const refused = (
  name: string,
  { line, problem }: Mistaken,
): ReadRelease & { readonly ok: false } => ({
  ok: false,
  problem: `the settings of the service cannot be used.\n${name}, line ${line}: ${problem}`,
});

export const readServiceFile = (text: string) => readYaml(text, WRITTEN);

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
