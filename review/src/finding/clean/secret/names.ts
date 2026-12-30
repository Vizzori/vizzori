/** Whether a name in code or in a settings file is one of a secret, such as `DB_PASS` or `apiKey`. */
export function namesSecret(name: string): boolean {
  if (name.length > MOST_LETTERS) return false;
  const words = wordsOf(name);
  // `tokenType` and `secretName` are about a secret, and hold none.
  if (words.length === 0 || ABOUT_ONE.has(words.at(-1) ?? "")) return false;
  return (
    words.some((word) => SECRETS.test(word)) || KEYS.test(`_${words.join("_")}`)
  );
}

/** Tokens are also what a parser reads, so a simple word beside such a name is hardly a secret. */
export const mayBeOfParser = (name: string): boolean =>
  wordsOf(name).every(
    (word) =>
      !SECRETS.test(word) || /^tokens?$/.test(word) || word === "credentials",
  );

export const wordsOf = (name: string): readonly string[] =>
  name
    .replace(/([a-z\d])([A-Z])/g, "$1_$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z\d]+/)
    // `password2` is one, too.
    .map((word) => word.replace(/^([a-z]+)\d{1,3}$/, "$1"))
    .filter((word) => word !== "");

const MOST_LETTERS = 120;

const SECRETS =
  /(?:password|passwd|passphrase|passcode|secret|credential|apikey|authtoken|accesstoken|refreshtoken)s?$|^(?:pwd|pass|pw|token|creds?|mnemonic)$|(?:db|root|admin|user|my)(?:pwd|pass)$/;

/** One word more tells which key it is. A `primaryKey` is none of them. */
const KEYS =
  /_(?:api|access|account|private|signing|encryption|auth|secret|master|session|client|service|storage|license|webhook)_(?:access_)?key(?:_|$)/;

const ABOUT_ONE: ReadonlySet<string> = new Set(
  `algorithm alg age allowed at attempts audience available balance budget button callback changed charset
  checksum class client closed column component config confirm confirmation context controller cookie
  cost count created criteria decimals description digest dialog disabled digits docs duration enabled encoder
  encoding endpoint env error errors exception exists expiration expired expires expiry factory field
  file fingerprint folder form format generator group handler hash hasher header headers help helper hint
  id ids index info input interval invalid issuer kind label last length level lifetime limit limits link list
  location manager map max message method min minutes missing mode model module ms name names needed note
  number ok option options owner page parser path pattern placeholder policy position prefix price
  prompt properties provider reader ref reference regex region repository required reset response
  result revision role roles rotation rule rules schema scope scopes seconds service sha size source
  state status store strategy strength suffix supplier symbol table text time timeout title ttl
  type types updated uri url usage used user username valid validation validator verified version view
  visible warning width window`.split(/\s+/),
);
