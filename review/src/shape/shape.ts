/** What one value from outside must be, and how to call it when it is not. */
export interface Check<T> {
  readonly called: string;
  holds(value: unknown): value is T;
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
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return "it is not an object with fields";
  const given = new Map<string, unknown>(Object.entries(value));
  for (const name of given.keys()) {
    if (!Object.hasOwn(shape, name)) return `there is no field ${name}`;
  }
  for (const [name, check] of Object.entries<Check<unknown>>(shape)) {
    if (!check.holds(given.get(name))) return `${name} must be ${check.called}`;
  }
  return undefined;
}

export const TEXT: Check<string> = {
  called: "text",
  holds: (value) => typeof value === "string",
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
