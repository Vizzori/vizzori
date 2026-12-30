/** What one value from outside must be, and how to call it when it is not. */
export interface Check<T> {
  readonly called: string;
  holds(value: unknown): value is T;
  /** What is wrong inside, for something with fields of its own. */
  readonly inside?: (value: unknown) => Mistake | undefined;
}

/** A field, by the names that lead to it, and what it must be. Nothing when there is no such field. */
export interface Mistake {
  readonly path: readonly string[];
  readonly called: string | undefined;
  /** The fields there are in that place, when this is none of them. */
  readonly known?: readonly string[];
}

/** Every field of an object from outside. A field that is not here is a mistake. */
export type Shape<T> = { readonly [Name in keyof T]-?: Check<T[Name]> };

export function fits<T>(value: unknown, shape: Shape<T>): value is T {
  return problemWith(value, shape) === undefined;
}

/** The first thing that is wrong, for a person. */
export function problemWith<T>(
  value: unknown,
  shape: Shape<T>,
): string | undefined {
  const mistake = mistakeIn(value, shape);
  return mistake === undefined ? undefined : describe(mistake);
}

export function describe({ path, called }: Mistake): string {
  if (path.length === 0) return "it is not an object with fields";
  const name = path.join(".");
  return called === undefined
    ? `there is no field ${name}`
    : `${name} must be ${called}`;
}

export function mistakeIn<T>(
  value: unknown,
  shape: Shape<T>,
): Mistake | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return { path: [], called: undefined };
  const given = new Map<string, unknown>(Object.entries(value));
  for (const name of given.keys()) {
    if (!Object.hasOwn(shape, name))
      return { path: [name], called: undefined, known: Object.keys(shape) };
  }
  for (const [name, check] of Object.entries<Check<unknown>>(shape)) {
    if (check.holds(given.get(name))) continue;
    const within = check.inside?.(given.get(name));
    // Without a name in it, the mistake is that this has no fields at all.
    return within === undefined || within.path.length === 0
      ? { path: [name], called: check.called }
      : { ...within, path: [name, ...within.path] };
  }
  return undefined;
}

export const TEXT: Check<string> = {
  called: "text",
  holds: (value) => typeof value === "string",
};

export const YES_OR_NO: Check<boolean> = {
  called: "true or false",
  holds: (value) => typeof value === "boolean",
};

export const WHOLE_NUMBER: Check<number> = {
  called: "a whole number above zero",
  holds: (value): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value > 0,
};

export function oneOf<const T extends string>(values: readonly T[]): Check<T> {
  return {
    called: `one of ${values.join(", ")}`,
    holds: (value): value is T => values.some((one) => one === value),
  };
}

export function listOf<T>(item: Check<T>): Check<readonly T[]> {
  return {
    called: `a list, each item ${item.called}`,
    holds: (value): value is readonly T[] =>
      Array.isArray(value) && value.every((one) => item.holds(one)),
  };
}

/** A list in which nothing at all is a mistake. */
export function someOf<T>(item: Check<T>): Check<readonly T[]> {
  const list = listOf(item);
  return {
    called: `${list.called}, and not empty`,
    holds: (value): value is readonly T[] =>
      list.holds(value) && value.length > 0,
  };
}

export function objectOf<T>(shape: Shape<T>): Check<T> {
  return {
    called: `an object with ${Object.keys(shape).join(", ")}`,
    holds: (value) => fits(value, shape),
    inside: (value) => mistakeIn(value, shape),
  };
}

/** An object whose fields somebody else names, each with a value of the same kind. */
export function mapOf<T>(
  name: Check<string>,
  item: Check<T>,
): Check<Readonly<Record<string, T>>> {
  const inside = (value: unknown): Mistake | undefined => {
    if (typeof value !== "object" || value === null || Array.isArray(value))
      return { path: [], called: undefined };
    for (const [field, one] of Object.entries(value)) {
      if (!name.holds(field)) return { path: [field], called: name.called };
      if (item.holds(one)) continue;
      const within = item.inside?.(one);
      return within === undefined || within.path.length === 0
        ? { path: [field], called: item.called }
        : { ...within, path: [field, ...within.path] };
    }
    return undefined;
  };
  return {
    called: `fields, each ${name.called}`,
    holds: (value): value is Readonly<Record<string, T>> =>
      inside(value) === undefined,
    inside,
  };
}

/** An object of a stranger. It may have more fields than we read. */
export function atLeast<T>(shape: Shape<T>): Check<T> {
  const checks = Object.entries<Check<unknown>>(shape);
  return {
    called: `an object with at least ${Object.keys(shape).join(", ")}`,
    holds: (value): value is T => {
      if (typeof value !== "object" || value === null) return false;
      const given = new Map<string, unknown>(Object.entries(value));
      return checks.every(([name, check]) => check.holds(given.get(name)));
    },
  };
}

export function orNull<T>(check: Check<T>): Check<T | null> {
  return {
    called: `${check.called}, or null`,
    holds: (value): value is T | null => value === null || check.holds(value),
  };
}

/** A field that may be missing. One without a value is not missing. */
export function maybe<T>(check: Check<T>): Check<T | undefined> {
  return {
    ...check,
    holds: (value): value is T | undefined =>
      value === undefined || check.holds(value),
  };
}

/** At least one of them. Each is asked for itself, so what they have in common must differ. */
export function anyOf<const T extends readonly unknown[]>(
  ...checks: { readonly [At in keyof T]: Check<T[At]> }
): Check<T[number]> {
  return {
    called: checks.map(({ called }) => called).join(", or "),
    holds: (value): value is T[number] =>
      checks.some((check) => check.holds(value)),
  };
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Undefined fits no check, so whoever asks refuses it.
    return undefined;
  }
}
