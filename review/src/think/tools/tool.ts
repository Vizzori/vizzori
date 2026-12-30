import type { Limit } from "../../model/meter.ts";

/** What the model gets back. With `ok: false` it is told what was wrong and may try again. */
export interface ToolAnswer {
  readonly ok: boolean;
  readonly text: string;
  /** No tool will give anything any more because of this limit, so the model has to answer. */
  readonly over?: Limit;
  /** Called when the model really gets it. */
  readonly onShown?: () => void;
}

interface Values {
  readonly string: string;
  readonly integer: number;
  readonly boolean: boolean;
}

interface Field {
  readonly type: keyof Values;
  readonly description: string;
  readonly required?: true;
}

type Fields = Readonly<Record<string, Field>>;

type InputOf<F extends Fields> = {
  readonly [Name in keyof F]:
    | Values[F[Name]["type"]]
    | (F[Name] extends { readonly required: true } ? never : undefined);
};

export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: "object";
    readonly properties: Readonly<
      Record<string, { type: keyof Values; description: string }>
    >;
    readonly required: readonly string[];
    readonly additionalProperties: false;
  };
  /** Takes whatever the model sent and checks it first. */
  run(input: unknown, signal: AbortSignal): Promise<ToolAnswer>;
}

/** The fields are both what the model is told and what its input is checked against. */
export function defineTool<F extends Fields>(
  about: {
    readonly name: string;
    readonly description: string;
    readonly fields: F;
  },
  run: (input: InputOf<F>, signal: AbortSignal) => Promise<ToolAnswer>,
): Tool {
  const fields = Object.entries(about.fields);
  return {
    name: about.name,
    description: about.description,
    inputSchema: {
      type: "object",
      properties: Object.fromEntries(
        fields.map(([name, { type, description }]) => [
          name,
          { type, description },
        ]),
      ),
      required: fields
        .filter(([, { required }]) => required)
        .map(([name]) => name),
      additionalProperties: false,
    },
    async run(input, signal) {
      if (fits(input, about.fields)) return run(input, signal);
      return { ok: false, text: `${problemWith(input, about.fields)}.` };
    },
  };
}

/** A longer line is cut, wherever the model sees it. */
export const MAX_LINE_LENGTH = 2_000;

/** Shortens a line that would fill the answer, and says how much is missing. */
export function shorten(line: string, max: number): string {
  if (line.length <= max) return line;
  return `${line.slice(0, max)} [${line.length - max} more characters]`;
}

function fits<F extends Fields>(
  input: unknown,
  fields: F,
): input is InputOf<F> {
  return problemWith(input, fields) === undefined;
}

function problemWith(input: unknown, fields: Fields): string | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return "The input is not an object";
  }
  const given = new Map<string, unknown>(Object.entries(input));
  for (const name of given.keys()) {
    if (!Object.hasOwn(fields, name))
      return `${name} is not a field of this tool`;
  }
  for (const [name, { type, required }] of Object.entries(fields)) {
    const value = given.get(name);
    if (value === undefined) {
      if (required) return `${name} is missing`;
    } else if (!CHECKS[type].holds(value)) {
      return `${name} is not ${CHECKS[type].called}`;
    }
  }
  return undefined;
}

const CHECKS: Readonly<
  Record<
    keyof Values,
    { readonly called: string; holds(value: unknown): boolean }
  >
> = {
  string: { called: "a string", holds: (value) => typeof value === "string" },
  integer: {
    called: "a whole number",
    holds: (value) => Number.isSafeInteger(value),
  },
  boolean: {
    called: "true or false",
    holds: (value) => typeof value === "boolean",
  },
};
