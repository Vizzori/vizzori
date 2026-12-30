import { createHash } from "node:crypto";
import {
  cutPrivateKeys,
  hidePrivateKeys,
  type Cut,
} from "./secret/private-key.ts";

/** What stands in its place. */
export const CUT = "[looks like a key]";

/**
 * Tokens that say by their beginning what they are. The lookbehind keeps `task-runner` from being
 * read as something that begins with `sk-`.
 *
 * Sources for the first two, read on 2026-12-28: docs.github.com, About authentication to GitHub,
 * and docs.gitlab.com/security/tokens. A token of a GitHub App has dots in it now, and no fixed length.
 */
const KNOWN: readonly RegExp[] = [
  /(?<![A-Za-z0-9])(?:gh[pousr]|github_pat)_[\w.-]{15,}[\w-]/g,
  /(?<![A-Za-z0-9])gl(?:pat|oas|dt|rt|rtr|cbt|jsrt|ptt|ft|imt|agent|wt|soat|ffct|hcat)-[\w.-]{15,}[\w-]/g,
  /_gitlab_session=[\w%-]{16,}/g,
  // Anthropic, OpenAI and others. Words with hyphens have no digit in them as a rule.
  /(?<![A-Za-z0-9])sk-(?=[\w-]{0,40}\d)[\w-]{16,}/g,
  // AWS, Google, Slack, Stripe
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9])(?:AIza|ya29\.)[\w-]{30,}/g,
  /(?<![A-Za-z0-9])(?:xox[a-z]|xapp)-[\w-]{10,}/g,
  /(?<![A-Za-z0-9])(?:[rs]k_(?:live|test)|whsec)_\w{10,}/g,
  // npm, Hugging Face, PyPI, SendGrid
  /(?<![A-Za-z0-9])(?:npm_|hf_|pypi-)[\w-]{20,}/g,
  /(?<![A-Za-z0-9])SG\.[\w-]{16,}\.[\w-]{16,}/g,
  // DigitalOcean, Shopify, Grafana, Vault, Docker, age, Telegram
  /(?<![A-Za-z0-9])(?:do[opr]_v1_|shp(?:at|ca|pa|ss)_|gls?[ac]_|hv[sbr]\.|dckr_pat_)[\w+/=-]{20,}/g,
  /(?<![A-Za-z0-9])AGE-SECRET-KEY-1[A-Z0-9]{20,}/g,
  /(?<![A-Za-z0-9])\d{8,10}:AA[\w-]{30,}/g,
  /(?<=hooks\.slack\.com\/services\/)[\w/]{20,}/g,
];

/**
 * A JSON Web Token: three parts, and the first two are JSON. The second one may be missing here, and
 * then it is no token. So every letter is read once, however often such a word begins again in it.
 */
const JSON_TOKEN = /(?<![A-Za-z0-9])eyJ[\w-]{8,}(\.[\w-]{8,}(?:\.[\w-]+)?)?/g;

/** The name of a secret, and what stands between it and the value. */
const NAMED = String.raw`(?:pass(?:word|wd|phrase)|pwd|secret|token|credential|(?:api|access|account|private|signing|encryption|auth)[_-]?key)[\w-]{0,30}["'\`]?\s{0,3}(?:=>|:=|:|!?={1,3})\s{0,3}`;

/** A value in quotation marks is a value, whatever it looks like. */
const NAMED_QUOTED = new RegExp(
  String.raw`(${NAMED})(["'\`])[^\s"'\`]{8,}\2`,
  "gi",
);

/** Without them it may be code, such as `token = request.token`. So a digit has to be in it, and no call or field may follow. */
const NAMED_BARE = new RegExp(
  String.raw`(${NAMED})(?=[\w+/=-]{0,60}\d)[\w+/=-]{12,400}(?![\w+/=.(\[-])`,
  "gi",
);

const IN_HEADER =
  /(?<![A-Za-z0-9])((?:bearer|basic)\s{1,3})(?=[\w+/=.~-]{0,60}[\d=+])[\w+/=.~-]{11,}[\w=]/gi;

const IN_ADDRESS =
  /(?<![A-Za-z0-9])([a-z][a-z0-9+.-]{0,20}:\/\/[^\s:/@]{0,100}:)[^\s/@]{1,200}(?=@)/gi;

const LONG_WORD = /[A-Za-z0-9]{20,}/g;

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
export const withoutKeys = (text: string): string =>
  words(
    named(
      cutPrivateKeys(text, () => CUT),
      () => CUT,
    ),
    () => CUT,
  );

/** Hides what looks like a key from a model, and counts it. It keeps nothing of it. */
export interface KeyMask {
  /** For code. As many lines come out as went in, so every line keeps its number, and none goes in silence. */
  hide(text: string): string;
  /**
   * For whole texts of ours, with names of files in them. It leaves words alone that only look like
   * chance: such a name must stay as it is, or no tool finds the file.
   */
  hideNamed(text: string): string;
  /** How many different ones there were. */
  count(): number;
}

export function startMask(): KeyMask {
  const seen = new Set<string>();
  const cut = (key: string): string => {
    seen.add(createHash("sha256").update(key).digest("base64"));
    return CUT;
  };
  const known = (text: string): string =>
    named(hidePrivateKeys(text, cut), cut);
  return {
    hide: (text) => words(known(text), cut),
    hideNamed: known,
    count: () => seen.size,
  };
}

/** What its form, or the name beside it, gives away. */
function named(text: string, cut: Cut): string {
  /** The part that is no secret stays. */
  const after = (whole: string, name: string): string =>
    name + cut(whole.slice(name.length));
  return KNOWN.reduce((rest, shape) => rest.replace(shape, cut), text)
    .replace(JSON_TOKEN, (token, second?: string) =>
      second === undefined ? token : cut(token),
    )
    .replace(
      NAMED_QUOTED,
      (whole: string, name: string, quote: string) =>
        name + quote + cut(whole.slice(name.length + 1, -1)) + quote,
    )
    .replace(NAMED_BARE, after)
    .replace(IN_HEADER, after)
    .replace(IN_ADDRESS, after);
}

const words = (text: string, cut: Cut): string =>
  text
    .replace(LINE_OF_KEY, (line) =>
      /[A-Z]/.test(line) && /[a-z]/.test(line) && /\d/.test(line)
        ? cut(line)
        : line,
    )
    .replace(LONG_WORD, (word) => (looksRandom(word) ? cut(word) : word));

/** Digits in many places between letters. A name such as `monthlyReport2` has them in one. */
function looksRandom(word: string): boolean {
  return (word.match(/\d+/g) ?? []).length >= 3;
}
