import type { Cut } from "./private-key.ts";

/**
 * Tokens that say by their beginning what they are. The lookbehind keeps `task-runner` from being
 * read as something that begins with `sk-`.
 *
 * Sources for the first two, read on 2026-12-28: docs.github.com, About authentication to GitHub,
 * and docs.gitlab.com/security/tokens. A token of a GitHub App has dots in it now, and no fixed length.
 */
const KNOWN: readonly RegExp[] = [
  /_gitlab_session=[\w%-]{16,}/g,
  /(?<![A-Za-z0-9])(?:gh[pousr]|github_pat)_[\w.-]{15,}[\w-]/g,
  /(?<![A-Za-z0-9])gl(?:pat|oas|dt|rt|rtr|cbt|jsrt|ptt|ft|imt|agent|wt|soat|ffct|hcat)-[\w.-]{15,}[\w-]/g,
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
];

/**
 * A JSON Web Token: three parts, and the first two are JSON. The second one may be missing here, and
 * then it is no token. So every letter is read once, however often such a word begins again in it.
 */
const JSON_TOKEN = /(?<![A-Za-z0-9])eyJ[\w-]{8,}(\.[\w-]{8,}(?:\.[\w-]+)?)?/g;

/** Addresses that are a secret themselves: whoever knows one may write there. */
const AFTER: readonly RegExp[] = [
  /(hooks\.slack\.com\/services\/)[\w/]{20,}/g,
  /(discord(?:app)?\.com\/api\/webhooks\/\d{5,25}\/)[\w-]{20,}/gi,
  /(\.webhook\.office\.com\/)[^\s"'`<>]{20,1000}/gi,
  // Azure signs an address, and the signature opens it.
  /([?&]sig=)[\w%+/=-]{20,}/gi,
  // The two parts of a login, as npm and Docker keep them.
  /((?<![\w-])_auth\s{0,3}=\s{0,3}["']?)[\w+/]{6,}={0,2}/g,
  /("auth"\s{0,3}:\s{0,3}")[\w+/]{8,}={0,2}/g,
  /(?<![A-Za-z0-9])((?:bearer|basic)\s{1,3})(?=[\w+/=.~-]{0,60}[\d=+])[\w+/=.~-]{11,}[\w=]/gi,
  // What a person types.
  /(\bsshpass\s{1,3}-p\s{0,3}["']?)[^\s"'$[][^\s"']{2,200}/g,
  /(\bmysql(?:dump|admin)?\s[^\n]{0,200}?\s-p)[^\s"'$[-][^\s"']{2,200}/g,
  // A line of `.pgpass`: host, port, database, user. The ports are those of PostgreSQL and its pool.
  /((?<![\w.*:/-])[\w.*-]{1,100}:(?:54\d\d|6432|\*):[\w*-]{1,63}:[\w*-]{1,63}:)[^\s:"'`$][^\s:"'`]{3,200}/g,
  /(\bidentified\s{1,3}by\s{1,3}["'])[^\s"'$[][^\s"']{2,200}/gi,
];

/** A password as a server keeps it. Whoever has it can try words until one fits. */
const HASHES: readonly RegExp[] = [
  /\$(?:apr1|[156yPH]|2[abxy]|argon2(?:id|i|d)|scrypt)\$[\w./$=,+-]{20,300}/g,
  /(?<![A-Za-z0-9])pbkdf2_sha\d{1,3}\$\d{1,9}\$[\w./$=+-]{20,300}/g,
];

/** A name and a password. In an address it goes to the last `@`: nobody has to escape one before it. */
const LOGINS: readonly RegExp[] = [
  /(?<![A-Za-z0-9])([a-z][a-z0-9+.-]{0,20}:\/\/([^\s:/@"'`<>]{0,100}):)([^\s"'`<>]{1,200})(?=@[\w[])/gi,
  /((?<!\S)(?:-u|--user|--proxy-user)[ =]["']?([^\s:"'$]{1,80}):)([^\s"'$[][^\s"']{2,200})/g,
];

/** What gives itself away by its form, or by what stands right before it. */
export function hideKnown(text: string, cut: Cut): string {
  let rest = [...KNOWN, ...HASHES]
    .reduce(
      (all, shape) =>
        all.replace(shape, (token) =>
          isMadeOfWords(token) ? token : cut(token),
        ),
      text,
    )
    .replace(JSON_TOKEN, (token, second?: string) =>
      second === undefined ? token : cut(token),
    );
  for (const shape of AFTER)
    rest = rest.replace(
      shape,
      (whole, before: string) => before + cut(whole.slice(before.length)),
    );
  for (const shape of LOGINS)
    rest = rest.replace(
      shape,
      (whole, before: string, user: string, password: string) =>
        isNoPassword(password, user) ? whole : before + cut(password),
    );
  return rest;
}

/** Such as `sk_test_helpers_module` or `npm_install_dependencies_from_lockfile`: a name, and no token. */
function isMadeOfWords(token: string): boolean {
  const words = token.split(/[_-]/);
  return (
    words.length > 2 &&
    words.every((word) => /^(?:[a-z]{0,14}|\d{0,2}[a-z]{0,3})$/.test(word))
  );
}

/** A port and a path, the numbers of a user and a group, or something that puts the password there. */
const isNoPassword = (password: string, user: string): boolean =>
  /^\d{1,5}(?:\/|$)/.test(password) ||
  /^(?:\$[{(A-Z]|\{\{|\{\w*\}$|%[({s]|\*+$)/.test(password) ||
  (user !== "" && password === user);
