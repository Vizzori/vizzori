const CUT = "[looks like a key]";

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
  // A JSON Web Token: three parts, and the first two are JSON.
  /(?<![A-Za-z0-9])eyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]+)?/g,
];

/** With its end, or as far as it still looks like one: somebody may have shortened it. */
const PRIVATE_KEY =
  /-----BEGIN [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----(?:[\s\S]{0,20000}?-----END [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----|(?:(?:\\[nr]|\s)*[A-Za-z0-9+/=]{20,})*)/g;

/** The name of a secret, and what stands between it and the value. */
const NAMED = String.raw`(?:pass(?:word|wd|phrase)|pwd|secret|token|credential|(?:api|access|private|signing|encryption|auth)[_-]?key)[\w-]{0,30}["'\`]?\s{0,3}(?:=>|:=|:|!?={1,3})\s{0,3}`;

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

/**
 * Cuts out what looks like a key. It is a net and no proof: a password of plain words, with no name
 * beside it, looks like any other text.
 *
 * It rather cuts too much. A person can look up what is missing here in the record, and nobody can
 * take back a key that stood in a pull request.
 */
export function withoutKeys(text: string): string {
  const cut = KNOWN.reduce(
    (rest, shape) => rest.replace(shape, CUT),
    text.replace(PRIVATE_KEY, CUT),
  );
  return cut
    .replace(NAMED_QUOTED, `$1$2${CUT}$2`)
    .replace(NAMED_BARE, `$1${CUT}`)
    .replace(IN_HEADER, `$1${CUT}`)
    .replace(IN_ADDRESS, `$1${CUT}`)
    .replace(LONG_WORD, (word) => (looksRandom(word) ? CUT : word));
}

/** Digits in many places between letters. A name such as `monthlyReport2` has them in one. */
function looksRandom(word: string): boolean {
  return (word.match(/\d+/g) ?? []).length >= 3;
}
