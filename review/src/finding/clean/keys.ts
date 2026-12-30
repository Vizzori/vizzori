import { createHash } from "node:crypto";
import { hideKnown } from "./secret/known.ts";
import { hideNamedValues } from "./secret/named.ts";
import {
  cutPrivateKeys,
  hidePrivateKeys,
  type Cut,
} from "./secret/private-key.ts";

/** What stands in its place. */
export const CUT = "[looks like a key]";

/** In such a file a value stands without quotation marks, and everything in it is a value. */
const SETTINGS =
  /\.(?:ya?ml|env|ini|properties|conf|cfg|cnf|config|toml|tfvars|netrc|npmrc|pypirc)$|(?:^|\/)(?:\.env[^/]*|\.netrc|\.npmrc|credentials)$/i;

/**
 * The name of some content: a commit, or a checksum in a lock file or behind a pinned action. When one is
 * exchanged for another, somebody has to see it. The other words may be a key.
 */
const DIGEST_OR_WORD =
  /(?:\bsha(?:1|224|256|384|512)[-:=]|\bh1:|\bmd5[-:=])[\w+/=-]{20,}|[A-Za-z0-9]{20,}/g;
const HEX_OF_A_COMMIT =
  /^(?:[\da-f]{40}|[\da-f]{64}|[\da-f]{96}|[\da-f]{128})$/i;

/** A line from the middle of a key, of which nobody sees the beginning. */
const LINE_OF_KEY =
  /(?<=^[\s"'`+]{0,40})[A-Za-z0-9/][A-Za-z0-9+/]{59,}={0,2}(?=[\s"'`+,;\\n]{0,8}$)/gm;

/**
 * Cuts out what looks like a key, for a message. It is a net and no proof: a password of plain words, with no name
 * beside it, looks like any other text.
 *
 * It rather cuts too much. A person can look up what is missing here in the record, and nobody can
 * take back a key that stood in a pull request.
 */
export function withoutKeys(text: string): string {
  const cut = (): string => CUT;
  return words(named(cutPrivateKeys(text, cut), cut), cut);
}

/** Hides what looks like a key from a model, and counts it. It keeps nothing of it. */
export interface KeyMask {
  /** For code. As many lines come out as went in, so every line keeps its number, and none goes in silence. The path says whether it is code at all. */
  hide(text: string, path?: string): string;
  /**
   * For whole texts of ours, with names of files in them. It leaves words alone that only look like
   * chance, and every name that `keep` has heard of.
   */
  hideNamed(text: string): string;
  /**
   * The name of a file, as it is. Whatever it looks like, it must stay so in our texts: no tool finds
   * the file under another one, and a finding about it would be lost.
   */
  keep(name: string): string;
  /** How many different ones there were. */
  count(): number;
}

export function startMask(): KeyMask {
  const seen = new Set<string>();
  const cut = (key: string): string => {
    seen.add(createHash("sha256").update(key).digest("base64"));
    return CUT;
  };
  const known = (text: string, path = ""): string =>
    named(hidePrivateKeys(text, cut), cut, SETTINGS.test(path));
  /** Only those that would not stay by themselves. */
  const kept = new Set<string>();
  return {
    hide: (text, path) => words(known(text, path), cut),
    hideNamed: (text) =>
      kept.size === 0
        ? known(text)
        : text
            .split(anyOf(kept))
            .map((part, at) => (at % 2 === 0 ? known(part) : part))
            .join(""),
    keep: (name) => {
      if (named(name, () => CUT) !== name) kept.add(name);
      return name;
    },
    count: () => seen.size,
  };
}

/** The longer ones first: one name may begin another. */
const anyOf = (names: ReadonlySet<string>): RegExp =>
  new RegExp(
    `(${[...names]
      .toSorted((one, other) => other.length - one.length)
      .map((name) => name.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&"))
      .join("|")})`,
  );

/** What its form, or the name beside it, gives away. */
const named = (text: string, cut: Cut, inSettings = false): string =>
  hideNamedValues(hideKnown(text, cut), { inSettings, cut });

/** What only looks like chance. */
const words = (text: string, cut: Cut): string =>
  text
    .replace(LINE_OF_KEY, (line) =>
      /[A-Z]/.test(line) && /[a-z]/.test(line) && /\d/.test(line)
        ? cut(line)
        : line,
    )
    .replace(DIGEST_OR_WORD, (word) =>
      looksRandom(word) && !HEX_OF_A_COMMIT.test(word) && /^[^-:=]*$/.test(word)
        ? cut(word)
        : word,
    );

/** Digits in many places between letters. A name such as `monthlyReport2` has them in one. */
function looksRandom(word: string): boolean {
  return (word.match(/\d+/g) ?? []).length >= 3;
}
