import { writeFile } from "node:fs/promises";
import { join } from "node:path";
// oxlint-disable-next-line no-restricted-imports -- It reads certificates and opens no connection.
import { getCACertificates } from "node:tls";
import type { Environment, ReadVariable } from "../../access/access.ts";

export const FETCH_MINUTES = "VIZZORI_FETCH_MINUTES";
/** The first time, a whole repository comes. */
const DEFAULT_MINUTES = 30;

/**
 * How this computer reaches others, as Node.js was told. Git asks the same code host as the rest of
 * the program, so it goes the same way. It gets this from us, because it reads no settings.
 */
export interface Outside {
  /** By the beginning of an address. An address of a proxy may hold a password. */
  readonly proxies: {
    readonly http: string | undefined;
    readonly https: string | undefined;
  };
  /** Hosts that need no proxy, in the words of git. */
  readonly noProxy: string;
  /** Whether a company has certificates of its own, beside those everybody knows. */
  readonly ownCertificates: boolean;
  /** So long one fetch may take. */
  readonly fetchLimitMs: number;
}

export function readFetchLimit(environment: Environment): ReadVariable<number> {
  const value = environment[FETCH_MINUTES] || String(DEFAULT_MINUTES);
  return /^[1-9]\d{0,2}$/.test(value)
    ? { ok: true, value: Number(value) * 60_000 }
    : {
        ok: false,
        problem: `${FETCH_MINUTES} must be a whole number of minutes, from 1 to 999.`,
      };
}

/** The variables are those of Node.js. It passes over the ones of a proxy unless it is told to look. */
export function readOutside(environment: Environment): Outside {
  const looks = environment["NODE_USE_ENV_PROXY"] === "1";
  const read = (name: string): string | undefined =>
    looks
      ? environment[name.toLowerCase()] || environment[name] || undefined
      : undefined;
  const limit = readFetchLimit(environment);
  return {
    // The command refuses a wrong one before it gets here.
    fetchLimitMs: limit.ok ? limit.value : DEFAULT_MINUTES * 60_000,
    proxies: { http: read("HTTP_PROXY"), https: read("HTTPS_PROXY") },
    // To Node.js `*.example.com` is what `.example.com` is to git.
    noProxy: (read("NO_PROXY") ?? "").replaceAll("*.", "."),
    ownCertificates:
      (environment["NODE_EXTRA_CA_CERTS"] ?? "") !== "" ||
      environment["NODE_USE_SYSTEM_CA"] === "1",
  };
}

/**
 * Settings of git for one address. They are more exact than any that name no address, so nothing in
 * the folder of the code can name another proxy or turn the check of certificates off.
 */
export async function wayTo(
  url: string,
  { proxies, ownCertificates }: Outside,
  /** For a file with certificates. */
  folder: string,
): Promise<Readonly<Record<string, string>>> {
  const proxy = url.startsWith("https:") ? proxies.https : proxies.http;
  const always = {
    // Without a proxy this says so. Else git would look for one elsewhere.
    [`http.${url}.proxy`]: proxy ?? "",
    [`http.${url}.sslVerify`]: "true",
  };
  if (!ownCertificates) return always;
  // Node.js adds the certificates of a company to those it knows. Git takes them in place of its own,
  // so it gets all that Node.js has.
  const file = join(folder, "certificates.pem");
  await writeFile(file, `${getCACertificates("default").join("\n")}\n`, {
    mode: 0o600,
  });
  return {
    ...always,
    [`http.${url}.sslCAInfo`]: file,
    [`http.${url}.proxySSLCAInfo`]: file,
  };
}
