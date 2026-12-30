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

/** Whoever sets it to 1 says that nobody listens on the way. */
export const ALLOW_HTTP = "VIZZORI_ALLOW_HTTP";

/**
 * A key and the code under review go to this address. With plain http everybody on the way can read
 * both, and a copied address of a test looks like any other.
 */
export function readWebAddress(
  environment: Environment,
  name: string,
): ReadVariable<string> {
  const value = environment[name] ?? "";
  if (value === "") return notSet(name);
  const url = plainWebAddress(value);
  if (url === undefined)
    return {
      ok: false,
      problem: `${name} must be an http or https address with no password and no query in it.`,
    };
  return url.protocol === "https:" ||
    isHere(url.hostname) ||
    environment[ALLOW_HTTP] === "1"
    ? { ok: true, value }
    : {
        ok: false,
        problem: `${name} must begin with https: over http the key and the code can be read on the way. If nobody else is on that way, set ${ALLOW_HTTP}=1.`,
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

function plainWebAddress(text: string): URL | undefined {
  const url = URL.parse(text);
  return url !== null &&
    /^https?:$/.test(url.protocol) &&
    [url.username, url.password, url.search, url.hash].join("") === ""
    ? url
    : undefined;
}

/**
 * This computer. `URL` has written every other form of these addresses like this. Other names, such as
 * those below `localhost`, go to whoever answers for them.
 */
const HERE = ["localhost", "127.0.0.1", "[::1]"];

const isHere = (host: string): boolean => HERE.includes(host);

/**
 * What to change in the environment of this process before the first request. To Node.js a proxy is
 * for `http://localhost` as well: the proxy would read the key, and a rule that lets this address pass
 * without https would be wrong. Node.js looks at these variables with each request.
 */
export function neverByProxyHere(
  environment: Environment,
  /** The options Node.js itself was started with. */
  options: readonly string[],
): Readonly<Record<string, string>> {
  const proxies = [...options, environment["NODE_OPTIONS"] ?? ""].some((one) =>
    /(^|\s)--use-env-proxy(\s|$)/.test(one),
  );
  const without = environment["no_proxy"] ?? environment["NO_PROXY"] ?? "";
  // To git it is `::1`.
  const all =
    without.trim() === "*"
      ? "*"
      : [without, ...HERE, "::1"].filter((one) => one !== "").join(",");
  return {
    no_proxy: all,
    NO_PROXY: all,
    // An option of Node.js reaches neither git nor the steps of a review.
    ...(proxies ? { NODE_USE_ENV_PROXY: "1" } : {}),
  };
}
