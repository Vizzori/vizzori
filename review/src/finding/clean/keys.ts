import { createHash } from "node:crypto";
import type { Place } from "../finding.ts";
import { hideKnown } from "./secret/known.ts";
import { isMixed, replaced, wordIn } from "./secret/line-of-key.ts";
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

/** A line from the middle of a key, of which nobody sees the beginning, is seldom shorter. */
const LINE_OF_KEY = 60;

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

/** A line of a file in which something was hidden. */
export interface Masked {
  readonly path: string;
  readonly side: Place["side"];
  readonly line: number;
}

/** The lines of some text, in the file they come from. */
export interface From {
  readonly path: string;
  /** Without it the text is the whole file, after the change. */
  readonly at?: (index: number) => Pick<Masked, "side" | "line"> | undefined;
}

/** Hides what looks like a key from a model, and counts it. It keeps nothing of it but its place. */
export interface KeyMask {
  /** For code. As many lines come out as went in, so every line keeps its number, and none goes in silence. */
  hide(text: string, from: From): string;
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
  /** Each line with one of them, once. For a key of many lines, the first. */
  places(): readonly Masked[];
}

/** Nobody reads a longer list, and a record holds it. */
const MOST_PLACES = 1_000;

export function startMask(): KeyMask {
  const seen = new Set<string>();
  const cut = (key: string): string => {
    seen.add(createHash("sha256").update(key).digest("base64"));
    return CUT;
  };
  const known = (text: string): string =>
    named(hidePrivateKeys(text, cut), cut);
  const places = new Map<string, Masked>();
  const note = (line: number, { path, at }: From): void => {
    const place =
      at === undefined ? { side: "new" as const, line: line + 1 } : at(line);
    if (place !== undefined && places.size < MOST_PLACES)
      places.set(`${place.side} ${place.line} ${path}`, { path, ...place });
  };
  /** Only those that would not stay by themselves. */
  const kept = new Set<string>();
  return {
    hide: (text, from) => {
      const open = hidePrivateKeys(text, cut);
      const inSettings = SETTINGS.test(from.path);
      const hidden = words(named(open, cut, inSettings), cut);
      const changed = changedLines(text, open);
      for (const line of changed) if (!changed.has(line - 1)) note(line, from);
      for (const line of changedLines(open, hidden)) note(line, from);
      return hidden;
    },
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
    places: () => [...places.values()],
  };
}

/** As many lines come out as went in, so they can be compared one by one. */
function changedLines(before: string, after: string): ReadonlySet<number> {
  if (before === after) return new Set();
  const lines = after.split("\n");
  return new Set(
    before.split("\n").flatMap((line, at) => (line === lines[at] ? [] : [at])),
  );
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
    .split("\n")
    .map((line) => {
      const found = line.length < LINE_OF_KEY ? undefined : wordIn(line);
      return found !== undefined &&
        found.word.length >= LINE_OF_KEY &&
        isMixed(found.word)
        ? replaced(line, found, cut)
        : line;
    })
    .join("\n")
    .replace(DIGEST_OR_WORD, (word, at: number, all: string) =>
      looksRandom(word) &&
      !HEX_OF_A_COMMIT.test(word) &&
      /^[^-:=]*$/.test(word) &&
      !isMd5(word, at, all)
        ? cut(word)
        : word,
    );

/**
 * Many services give out keys of just these letters. So it is a checksum only when its line says so, or
 * when a file is named behind it, as `md5sum` writes it.
 */
function isMd5(word: string, at: number, text: string): boolean {
  if (!/^[\da-f]{32}$/i.test(word)) return false;
  const before = text.slice(Math.max(0, at - 80), at).replace(/^[^]*\n/, "");
  const end = at + word.length;
  return (
    !/pass|pwd|secret|token|key/i.test(before) &&
    (/(?:md5|check_?sum|digest|etag|hash)[\s"'`:=,(>-]{0,20}$/i.test(before) ||
      (/^\s*$/.test(before) && /^ [ *][\w./-]/.test(text.slice(end, end + 3))))
  );
}

/** Digits in many places between letters. A name such as `monthlyReport2` has them in one. */
function looksRandom(word: string): boolean {
  return (word.match(/\d+/g) ?? []).length >= 3;
}
