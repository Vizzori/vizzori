import { mayBeOfParser, namesSecret, wordsOf } from "./names.ts";
import type { Cut } from "./private-key.ts";

/** A name, whatever comes before and after it. */
const NAME = /[A-Za-z_][\w-]*/g;

/** What may stand between a name and its value, and how sure it is then that a value follows. */
interface Way {
  readonly between: RegExp;
  /**
   * `quoted`: only in quotation marks. `code`: also a word that no program would have for a name.
   * `plain`: whatever stands there, because no name of a variable would.
   * `said`: a sentence, so only what no word of a language looks like.
   */
  readonly value: "quoted" | "code" | "plain" | "said";
  readonly before?: RegExp;
}

/** Each begins where the name ends. The bounds keep an odd text from taking long. */
const WAYS: readonly Way[] = [
  // `const password: string = `, `"password": `, `password => `, `password !== `
  {
    between:
      /\\?["'`]?\]?\s{0,3}(?::\s{0,3}(?:string|String|str|&str)\s{0,3})?(?:=>|:=|\|\|=|\?\?=|[!=]?={1,3}|:(?!:))\s{0,60}/y,
    value: "code",
  },
  // `process.env.DB_PASSWORD || `, `os.environ.get("DB_PASSWORD", `
  { between: /\s{0,3}(?:\|\||\?\?)\s{0,40}/y, value: "quoted" },
  // `setPassword(`, `password(`
  {
    between: /\(\s{0,20}/y,
    value: "quoted",
    before: /^(?:set|with|use|add|password|passwd|secret|apiKey|api_key)/i,
  },
  // `{ "name": "DB_PASSWORD", "value": `, and the same in YAML
  {
    between:
      /["'`]?\s{0,3},?\s{0,60}["']?(?:value|default|defaultValue)["']?\s{0,3}[:=]\s{0,3}/y,
    value: "plain",
  },
  // `variable "db_password" { default = `
  {
    between: /"\s{0,3}\{[^{}]{0,300}?\bdefault\s{0,9}=\s{0,3}/y,
    value: "quoted",
  },
  // `WITH PASSWORD 'x'`
  { between: /\s{1,3}(?=')/y, value: "quoted", before: /^PASSWORD$/i },
  // `<password>`
  { between: />\s{0,3}(?=[^\s<])/y, value: "plain", before: /<$/ },
  // `ENV POSTGRES_PASSWORD ` in a Dockerfile
  { between: / (?=\S)/y, value: "plain", before: /(?:^|\W)ENV $/ },
  // `the password is `
  { between: /\s(?:is|was):?\s{1,3}/y, value: "said" },
  // `--password `
  { between: /[ =](?!-)/y, value: "code", before: /(?:^|\s)--?$/ },
];

const QUOTED = /(\\?["'`])((?:\\[^\n]|(?!\1)[^\\\n]){1,100000}?)\1/y;
/** It has no end here: it goes on in another line, or somebody cut it off. */
const WITHOUT_END = /(["'`])([^\s"'`]{8,100000})(?=\s|$)/y;
const BARE = /[^\s"'`,;&<>()[\]{}]{4,4000}/y;
const LONGEST = 1_000;
const LONG = new RegExp(`[^\\s"'\`,;&<>()[\\]{}]{${LONGEST}}`, "y");
/** In a file of settings a value may have such signs in it, and goes to the end of the line. */
const REST_OF_LINE = /[^\s"'`#][^\n]{0,1000}/y;
/** The lines below `password: |`. */
const BLOCK =
  /[|>][-+\d]{0,2}[ \t]{0,9}\n((?:[ \t]+[^\n]{0,1000}(?:\n|$)){1,20})/y;

/** A list below `secrets` or `tokens` has names in it as a rule. */
const PASSWORDS = /(?:password|passwd|passphrase|passcode)s$/i;
/** An item with a name of its own is looked at by that name. */
const LIST =
  /(?:-[ \t]{1,9}(?![\w-]{1,60}:\s)[^\n]{0,1000}(?:\n[ \t]{0,40}|$)){1,50}/y;
const AFTER_HYPHEN =
  /(-[ \t]{1,9}["']?)([^\s"'#][^\n"']{0,900}?)["']?(?:[ \t]{1,9}#[^\n]*)?[ \t]{0,9}(?:\n[ \t]{0,40}|$)/g;
const ARRAY = /\[[^[\]]{1,4000}\]/y;
const IN_QUOTES = /(["'`])([^"'`\n]{1,1000})\1/g;

const SAID = /(["'`]?)([^\s"'`,;()<>[\]{}]{8,200})/y;
/** Such as `12characters` or `sha256-hashed`. */
const COUNT_OR_ALGORITHM =
  /^(?:\d+-?[a-z]+$|(?:sha|md|hs|rs|es|ps|aes|ed|argon|base|utf|pbkdf|hmac|oauth|bcrypt|scrypt|version|v)[-_]?\w{0,3}\d)/i;

/** Hides the values beside names of secrets. `inSettings`: the text is a file of settings, and no code. */
export function hideNamedValues(
  text: string,
  { inSettings, cut }: { readonly inSettings: boolean; readonly cut: Cut },
): string {
  let out = "";
  let done = 0;
  let read = 0;
  const hide = (from: number, to: number): void => {
    out += text.slice(done, from) + cut(text.slice(from, to));
    done = to;
  };
  for (const { 0: name, index } of text.matchAll(NAME)) {
    if (index < Math.max(done, read) || !namesSecret(name)) continue;
    const end = index + name.length;
    for (const { between, value, before } of WAYS) {
      if (
        before !== undefined &&
        !before.test(name) &&
        !before.test(text.slice(Math.max(0, index - 5), index))
      )
        continue;
      const start = endOf(between, text, end);
      if (start === undefined) continue;
      const ends = text.slice(end, start);
      const found = valueAt(text, start, {
        name,
        how:
          value === "code" &&
          ends !== " " &&
          (inSettings ||
            isOfAddress(text[index - 1], ends) ||
            isOfShell(name, ends))
            ? inSettings
              ? "settings"
              : "plain"
            : value,
        nextLine: ends.includes("\n"),
      });
      for (const [from, to] of found) hide(from, to);
      // A word this long is no place for other names, and nobody reads it again for each of them.
      if (endOf(LONG, text, start) !== undefined) read = start + LONGEST;
      if (found.length > 0) break;
    }
  }
  return out + text.slice(done);
}

/** `DB_PASSWORD=x` stands in a shell or in a file for one. A program has spaces there, or quotes. */
const isOfShell = (name: string, between: string): boolean =>
  between === "=" && /^[A-Z][A-Z\d_]*$/.test(name);

/** `?token=x`, or `;Password=x` among other parts of one text. */
const isOfAddress = (before: string | undefined, between: string): boolean =>
  between === "=" && /^[?&;:"'`]$/.test(before ?? "");

interface Looked {
  readonly name: string;
  readonly how: Way["value"] | "settings";
  readonly nextLine: boolean;
}

type Span = readonly [from: number, to: number];

function valueAt(
  text: string,
  at: number,
  { name, how, nextLine }: Looked,
): readonly Span[] {
  if (how === "said") return saidAt(text, at, name);
  if (PASSWORDS.test(name)) {
    const list = matchAt(LIST, text, at) ?? matchAt(ARRAY, text, at);
    if (list !== undefined) return itemsOf(list[0], at);
  }
  const quoted = matchAt(QUOTED, text, at) ?? matchAt(WITHOUT_END, text, at);
  if (quoted !== undefined) {
    const [, mark = "", value = ""] = quoted;
    const from = at + mark.length;
    return isSecret(value, name) ? [[from, from + value.length]] : [];
  }
  if (how === "quoted" || /["'`]/.test(text[at] ?? "")) return [];
  const block = matchAt(BLOCK, text, at);
  if (block !== undefined) return linesOf(block, at);
  if (how === "settings" && !nextLine) {
    const [rest = ""] = matchAt(REST_OF_LINE, text, at) ?? [];
    const value = rest.replace(/(?:\s+#.*|[\s,;]+)$/, "");
    return isSecret(value, name) && !isPartOfProgram(value)
      ? [[at, at + value.length]]
      : [];
  }
  const [value = ""] = matchAt(BARE, text, at) ?? [];
  const next = text[at + value.length] ?? "";
  if (!isSecret(value, name) || value.endsWith(":")) return [];
  const sure =
    how === "plain"
      ? !isPartOfProgram(value) && next !== "("
      : // In code it may be the name of a variable.
        value.length >= 12 &&
        /\d/.test(value.slice(0, 61)) &&
        /^[\w+/=-]+$/.test(value) &&
        !/[([{<]/.test(next);
  return sure ? [[at, at + value.length]] : [];
}

/** What a person tells another one, in a remark or in a text. */
function saidAt(text: string, at: number, name: string): readonly Span[] {
  const [, mark = "", all = ""] = matchAt(SAID, text, at) ?? [];
  const value = all.replace(/[.:]{1,3}$/, "");
  const from = at + mark.length;
  return !mayBeOfParser(name) &&
    value.length >= 8 &&
    /\d/.test(value) &&
    /[A-Za-z]/.test(value) &&
    !COUNT_OR_ALGORITHM.test(value) &&
    isSecret(value, name) &&
    !isPartOfProgram(value)
    ? [[from, from + value.length]]
    : [];
}

/** The items under a name such as `passwords`, each for itself. */
function itemsOf(list: string, at: number): readonly Span[] {
  const items = list.startsWith("[") ? IN_QUOTES : AFTER_HYPHEN;
  return [...list.matchAll(items)].flatMap((item): Span[] => {
    const [, before = "", value = ""] = item;
    const from = at + item.index + before.length;
    return isSecret(value, "password") ? [[from, from + value.length]] : [];
  });
}

/** Each line for itself, so that none is lost. */
function linesOf(block: RegExpExecArray, at: number): readonly Span[] {
  const [whole, lines = ""] = block;
  let from = at + whole.length - lines.length;
  const indent = /^[ \t]*/.exec(lines)?.[0] ?? "";
  const spans: Span[] = [];
  for (const line of lines.split("\n")) {
    if (line !== "" && !line.startsWith(indent)) break;
    const value = line.trim();
    const start = from + line.indexOf(value);
    if (value !== "" && !isMark(value) && !value.startsWith("-----"))
      spans.push([start, start + value.length]);
    from += line.length + 1;
  }
  return spans;
}

/** The shortest with a digit or a sign in it, and without. */
const LEAST = 4;
const LEAST_OF_LETTERS = 6;
/** Such as `"identifier"`, beside a name that may be one of a parser. */
const LEAST_OF_PARSER = 12;

function isSecret(value: string, name: string): boolean {
  const simple = /^[A-Za-z]+$/.test(value);
  const least = !simple
    ? LEAST
    : mayBeOfParser(name)
      ? LEAST_OF_PARSER
      : LEAST_OF_LETTERS;
  return (
    value.length >= least &&
    !isMark(value) &&
    !STANDS_FOR_ONE.test(value) &&
    !IS_A_PLACE.test(value) &&
    // The name of a variable that holds it, such as `OPENAI_API_KEY`.
    !/^[A-Z][A-Z\d]*(?:_[A-Z\d]+)+$/.test(value) &&
    !(/\s/.test(value) ? isProse(value) : isPlainWord(value))
  );
}

const isMark = (value: string): boolean => value.includes("[looks like a key]");

/** Somebody else puts the value there, such as `${PASSWORD}`, or there is none: `****`. */
const STANDS_FOR_ONE =
  /^(?:\$[{(A-Za-z_]|%[A-Za-z({]|\{\{|\{[\w.]*\}$|<[^>]*>$|@[\w./]+$|!\w|([*.xX•-])\1*$)|\$\{|\{\{|^(?:ENC|enc|vault|ssm|op|arn|secretsmanager):/;

/** Where a secret lies, and not the secret. */
const IS_A_PLACE =
  /^(?:https?:\/\/[^\s@]*|\.{1,2}(?:\/[\w.-]{1,60})+|(?:\/[a-z][a-z\d_.-]{0,40}){2,}|[\w-]{1,40}(?:\/[a-z\d_.-]{1,40})+\.[a-z]{2,5})$/;

/** Words that stand beside such names all the time. */
const COMMON: ReadonlySet<string> = new Set(
  `access admin always an any api app apikey apply auth authorization authentication auto basic bcrypt
  bearer body boolean bytes change changeme client code config confirm confirmation cookie credential
  credentials csrf custom current database default demo development disabled dummy empty enabled env example
  external fake false field file forgot from generate generated github header hidden id include inherit
  input invalid issue jwt key keys local login main many mock my name never new nil no none not null number
  oauth object of old omit on optional origin pass passphrase passwd password passwords path placeholder
  plain postgres private production provider public pwd read redacted refresh request required reset root
  same sample secret secrets service session set some staging string strong symbol system temporary test
  testing text the this token tokens true type undefined unknown update user username value vault
  verifier void weak with write wrong x xsrf yes your`.split(/\s+/),
);

/** A value such as `my-secret` tells nobody anything, and `readPassword` is a name in a program. */
const isPlainWord = (value: string): boolean =>
  /^[\w.-]+$/.test(value) &&
  !/\d{2}/.test(value) &&
  wordsOf(value).every((word) => COMMON.has(word));

/** Words of a language that no list of chance words has in it. */
const BETWEEN_WORDS =
  /(?:^|\s)(?:a|an|and|are|as|at|be|been|but|by|can|cannot|do|does|enter|for|from|has|have|if|in|is|it|may|must|need|needs|no|not|of|on|or|please|should|so|than|that|the|this|to|too|was|when|which|will|with|wrong|you|your)(?=[\s,.!?]|$)/i;

const isProse = (value: string): boolean =>
  BETWEEN_WORDS.test(value) ||
  /[.!?:]$/.test(value) ||
  // Two words with nothing odd in them, such as `Forgot password`.
  /^[A-Za-z]+(?: [A-Za-z]+){0,2}$/.test(value) ||
  // `a + b`, `f(x)`
  /\s(?:[-+*/%=<>|&?:]{1,3}|=>)\s|\w\(/.test(value);

/** A call, a field of something, or another piece of code. */
const isPartOfProgram = (value: string): boolean =>
  /\w\(|^[A-Za-z_$][\w$]*(?:(?:\?\.|\.|::|->)[A-Za-z_$][\w$]*)+$|^[[{(&*]|=>/.test(
    value,
  );

function endOf(shape: RegExp, text: string, at: number): number | undefined {
  shape.lastIndex = at;
  return shape.test(text) ? shape.lastIndex : undefined;
}

function matchAt(
  shape: RegExp,
  text: string,
  at: number,
): RegExpExecArray | undefined {
  shape.lastIndex = at;
  return shape.exec(text) ?? undefined;
}
