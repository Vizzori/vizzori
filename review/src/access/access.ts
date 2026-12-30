import { createHmac } from "node:crypto";
import { inspect } from "node:util";

/** A secret. Printed anywhere, by accident or on purpose, it reads `[key]`. */
export class Key {
  readonly #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  /** Only for the header of a request. */
  reveal(): string {
    return this.#value;
  }

  /** Only whoever has the key can make this out of the text. It does not give the key away. */
  sign(text: string): string {
    return createHmac("sha256", this.#value).update(text).digest("base64");
  }

  /** Tells this key from others, wherever somebody has to know which one it was. It opens nothing. */
  get name(): string {
    return this.sign("the name of this key").replace(/\W/g, "").slice(0, 16);
  }

  /** For text from the other side, which may repeat what it was sent. */
  hideIn(text: string): string {
    return text.replaceAll(this.#value, "[key]");
  }

  toString(): string {
    return "[key]";
  }

  toJSON(): string {
    return "[key]";
  }

  [inspect.custom](): string {
    return "[key]";
  }
}

/** What the command was started with. */
export type Environment = Readonly<Record<string, string | undefined>>;

/** A problem names the variable and never shows its value, which may be the secret itself. */
export type ReadVariable<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: string };

const notSet = (
  name: string,
): { readonly ok: false; readonly problem: string } => ({
  ok: false,
  problem: `${name} is not set.`,
});

export function readWebAddress(
  environment: Environment,
  name: string,
): ReadVariable<string> {
  const value = environment[name] ?? "";
  if (value === "") return notSet(name);
  return isPlainWebAddress(value)
    ? { ok: true, value }
    : {
        ok: false,
        problem: `${name} must be an http or https address with no password and no query in it.`,
      };
}

export function readKey(
  environment: Environment,
  name: string,
): ReadVariable<Key> {
  const value = environment[name] ?? "";
  if (value === "") return notSet(name);
  // A line break at the end is a common slip, and the error about a bad header would show the value.
  return /^[\x21-\x7e]+$/.test(value)
    ? { ok: true, value: new Key(value) }
    : {
        ok: false,
        problem: `${name} must have no spaces and no line breaks.`,
      };
}

function isPlainWebAddress(text: string): boolean {
  const url = URL.parse(text);
  return (
    url !== null &&
    /^https?:$/.test(url.protocol) &&
    [url.username, url.password, url.search, url.hash].join("") === ""
  );
}
