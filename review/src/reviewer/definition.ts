import { readdir, readFile } from "node:fs/promises";
import { KINDS, type Kind } from "../finding/finding.ts";
import type { RunLimits } from "../model/meter.ts";
import type { ModelTable } from "../model/prices.ts";
import { EFFORTS, type Effort } from "../model/question.ts";
import {
  objectOf,
  oneOf,
  someOf,
  TEXT,
  WHOLE_NUMBER,
  type Check,
  type Shape,
} from "../shape/shape.ts";
import { parseFile, refused, type Refused } from "./definition-file.ts";
import {
  LIMITS,
  microDollarsOf,
  MODE,
  msOf,
  NOT_YET,
  PATHS,
  type WrittenLimits,
} from "./fields.ts";

/** Who is asked, and what for. */
export interface AgentDefinition {
  readonly id: string;
  /** The exact model. The file may call it by an alias. */
  readonly model: string;
  readonly effort: Effort;
  readonly task: string;
}

/** A reviewer without the agent that verifies its findings. */
interface OwnDefinition extends AgentDefinition {
  /** The definition it comes from. `id` is the name of its entry in the settings, often the same. */
  readonly uses: string;
  readonly kinds: readonly Kind[];
  /** Patterns. One that begins with `!` leaves files out. */
  readonly paths: readonly string[];
  readonly maxFindings: number;
  /** For the whole run, verification included. */
  readonly limits: RunLimits;
  readonly mode: "on" | "off";
}

/** A reviewer as the release ships it: what it is told, what it may report, and its limits. */
export interface ReviewerDefinition extends OwnDefinition {
  readonly verifier: AgentDefinition;
  /** Patterns of files that no model may see, neither in the change nor through a tool. */
  readonly closedPaths: readonly string[];
}

/** Everything but the texts. They are long, and the hash of the instructions names them. */
export type ReviewerSettings = Omit<ReviewerDefinition, "task" | "verifier"> & {
  readonly verifier: Omit<AgentDefinition, "task">;
};

export function settingsOf(definition: ReviewerDefinition): ReviewerSettings {
  const { task: _task, verifier, ...own } = definition;
  const { task: _other, ...settings } = verifier;
  return { ...own, verifier: settings };
}

export type Read<T> = { readonly ok: true; readonly definition: T } | Refused;

const FOLDER = new URL("../../reviewers/", import.meta.url);

/** The second agent. It is no reviewer of its own. */
const VERIFIER = "verify";

/** The reviewers of this release, by their files. Nothing under review can change them. */
export async function definitionNames(): Promise<readonly string[]> {
  const files = await readdir(FOLDER);
  return files
    .flatMap((name) => /^([a-z0-9-]+)\.md$/.exec(name)?.[1] ?? [])
    .filter((name) => name !== VERIFIER)
    .toSorted();
}

/** `id` is one of the names above. */
export async function readDefinition(
  id: string,
  {
    models,
    closedPaths,
  }: Pick<ReviewerDefinition, "closedPaths"> & { readonly models: ModelTable },
): Promise<Read<ReviewerDefinition>> {
  const own = parseDefinition(await textOf(id), models);
  if (!own.ok) return refused(`${id}: ${own.problem}`);
  if (own.definition.id !== id)
    return refused(`${id}: its id is not the name of its file`);
  const verifier = parseVerifier(await textOf(VERIFIER), models);
  if (!verifier.ok) return refused(`${VERIFIER}: ${verifier.problem}`);
  return {
    ok: true,
    definition: {
      ...own.definition,
      verifier: verifier.definition,
      closedPaths,
    },
  };
}

function textOf(id: string): Promise<string> {
  return readFile(new URL(`${id}.md`, FOLDER), "utf8");
}

export function parseVerifier(
  text: string,
  models: ModelTable,
): Read<AgentDefinition> {
  const read = parseFile(text, AGENT_FIELDS);
  if (!read.ok) return read;
  const { fields, task } = read;
  const model = models.modelNamed(fields.model);
  return model === undefined
    ? unknownModel(fields.model)
    : { ok: true, definition: { ...fields, model, task } };
}

export function parseDefinition(
  text: string,
  models: ModelTable,
): Read<OwnDefinition> {
  const read = parseFile(text, FIELDS);
  if (!read.ok) return read;
  const { fields, task } = read;
  const { id, effort, kinds, paths, maxFindings, limits, mode } = fields;
  const model = models.modelNamed(fields.model);
  if (model === undefined) return unknownModel(fields.model);
  return {
    ok: true,
    definition: {
      id,
      uses: id,
      model,
      effort,
      kinds,
      paths,
      maxFindings,
      limits: {
        turns: limits.turns,
        timeMs: msOf(limits.minutes),
        microDollars: microDollarsOf(limits.usdPerRun),
      },
      mode,
      task,
    },
  };
}

function unknownModel(name: string): Refused {
  return refused(`model: ${name} is not one of the allowed models`);
}

type AgentFields = Omit<AgentDefinition, "task">;

interface Fields extends AgentFields {
  readonly kinds: readonly Kind[];
  readonly paths: readonly string[];
  readonly maxFindings: number;
  readonly limits: WrittenLimits;
  readonly mode: "on" | "off";
  readonly skills: unknown;
  readonly ladder: unknown;
}

/**
 * A repository may only narrow what a reviewer reads. For git that is simple as long as the release
 * begins with everything: any other pattern without `!` would come on top of what the team names.
 */
const EVERYTHING_BUT: Check<readonly string[]> = {
  called: "**, and after it only patterns that begin with !",
  holds: (value): value is readonly string[] => {
    if (!PATHS.holds(value)) return false;
    const [first, ...others] = value;
    return first === "**" && others.every((one) => one.startsWith("!"));
  },
};

const AGENT_FIELDS: Shape<AgentFields> = {
  id: TEXT,
  model: TEXT,
  effort: oneOf(EFFORTS),
};

const FIELDS: Shape<Fields> = {
  ...AGENT_FIELDS,
  kinds: someOf(oneOf(KINDS)),
  paths: EVERYTHING_BUT,
  maxFindings: WHOLE_NUMBER,
  limits: objectOf(LIMITS),
  mode: MODE,
  skills: NOT_YET,
  ladder: NOT_YET,
};
