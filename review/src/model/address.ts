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

/** Where the model is and what opens it: sluice and a pass, a provider and a key, or a fake. */
export interface ModelAddress {
  readonly url: string;
  readonly key: Key;
}

export type ReadAddress =
  | { readonly ok: true; readonly address: ModelAddress }
  | { readonly ok: false; readonly problem: string };

/**
 * Reads both from the environment the command was started with. A problem names the variable and
 * never shows its value, which may be the secret itself.
 */
export function readModelAddress(
  environment: Readonly<Record<string, string | undefined>>,
): ReadAddress {
  const url = environment["VIZZORI_MODEL_URL"] ?? "";
  const key = environment["VIZZORI_MODEL_TOKEN"] ?? "";
  if (!isPlainWebAddress(url)) {
    return {
      ok: false,
      problem:
        "VIZZORI_MODEL_URL must be an http or https address with no password and no query in it.",
    };
  }
  // A line break at the end is a common slip, and the error about a bad header would show the value.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    return {
      ok: false,
      problem:
        "VIZZORI_MODEL_TOKEN must be set, with no spaces and no line breaks.",
    };
  }
  return { ok: true, address: { url, key: new Key(key) } };
}

function isPlainWebAddress(text: string): boolean {
  const url = URL.parse(text);
  return (
    url !== null &&
    /^https?:$/.test(url.protocol) &&
    [url.username, url.password, url.search, url.hash].join("") === ""
  );
}
