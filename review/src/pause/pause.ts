import {
  atLeast,
  oneOf,
  TEXT,
  WHOLE_NUMBER,
  type Check,
} from "../shape/shape.ts";

/** Somebody we ask gets too many requests, and has to be left alone for a while. */
export interface Pause {
  readonly kind: "pause";
  readonly asks: "the code host" | "the model";
  /** The name of the key that was turned away. It holds for this one, and for no other. */
  readonly key: string;
  /** In milliseconds since 1970. */
  readonly until: number;
}

/**
 * Hears of a pause as soon as it is asked for, and not when whoever waits is done: until it is over,
 * nothing new should start that needs the same side with the same key.
 */
export type OnPause = (pause: Pause) => void;

/** One that comes from another process. */
export const PAUSE: Check<Pause> = atLeast({
  kind: oneOf(["pause"]),
  asks: oneOf(["the code host", "the model"]),
  key: TEXT,
  until: WHOLE_NUMBER,
});

export function pauseFor(
  asks: Pause["asks"],
  ms: number,
  { name: key }: { readonly name: string },
): Pause {
  return { kind: "pause", asks, key, until: Date.now() + Math.ceil(ms) };
}

/** The pause in milliseconds, which `Retry-After` gives in seconds or as a date. */
export function readRetryAfter(
  headers: Headers | undefined,
): number | undefined {
  const asked = headers?.get("retry-after") ?? "";
  const ms = /^\d{1,9}$/.test(asked)
    ? Number(asked) * 1_000
    : Date.parse(asked) - Date.now();
  return Number.isNaN(ms) ? undefined : Math.max(0, ms);
}
