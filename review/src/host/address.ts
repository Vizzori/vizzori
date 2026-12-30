import {
  readKey,
  readWebAddress,
  type Environment,
  type Key,
} from "../access/access.ts";
import type { Messages, PullRequestPlace } from "./code-host.ts";
import { onGitHub } from "./github.ts";
import { onGitLab } from "./gitlab.ts";

/** One pull request, and one key: whoever reads the code never holds the one that writes. */
export interface HostAccess {
  readonly place: PullRequestPlace;
  readonly key: Key;
}

/** What the part that writes needs besides. */
export interface WriteAccess extends HostAccess {
  readonly messages: Messages;
  /** What signs our record. A key of its own stays the same when the one for the host changes. */
  readonly signs: Key;
  /** Somebody said whose key it is, because the host does not tell a program. */
  readonly accountGiven: boolean;
}

const VARIABLES = {
  read: "VIZZORI_HOST_READ_TOKEN",
  write: "VIZZORI_HOST_WRITE_TOKEN",
} as const;

const RECORD_KEY = "VIZZORI_RECORD_KEY";
const ACCOUNT_ID = "VIZZORI_HOST_ACCOUNT_ID";

/**
 * The address of the host comes from the environment, together with its key, and not from the link.
 * A link may come from anybody, and the key would go wherever it leads.
 */
export function readHostAccess(
  environment: Environment,
  link: string,
  right: keyof typeof VARIABLES,
):
  | { readonly ok: true; readonly access: HostAccess }
  | { readonly ok: false; readonly problem: string } {
  const host = readWebAddress(environment, "VIZZORI_HOST_URL");
  if (!host.ok) return host;
  const key = readKey(environment, VARIABLES[right]);
  if (!key.ok) return key;

  const address = host.value.replace(/\/+$/, "");
  const path = pathOn(address, link);
  if (path === undefined)
    return {
      ok: false,
      problem: `${link} is not on ${address}, the host of VIZZORI_HOST_URL.`,
    };
  const place = onGitHub(address, path) ?? onGitLab(address, path);
  if (place === undefined)
    return {
      ok: false,
      problem: `${link} is no pull request of GitHub and no merge request of GitLab.`,
    };
  return { ok: true, access: { place, key: key.value } };
}

/** Both variables are for keys that live only an hour or belong to no person, such as those of an app. */
export function readWriteAccess(
  environment: Environment,
  link: string,
):
  | { readonly ok: true; readonly access: WriteAccess }
  | { readonly ok: false; readonly problem: string } {
  const host = readHostAccess(environment, link, "write");
  if (!host.ok) return host;
  const { place, key } = host.access;
  const signs =
    environment[RECORD_KEY] === undefined
      ? { ok: true as const, value: key }
      : readKey(environment, RECORD_KEY);
  if (!signs.ok) return signs;
  const account = environment[ACCOUNT_ID];
  if (account !== undefined && !/^[1-9]\d{0,14}$/.test(account))
    return {
      ok: false,
      problem: `${ACCOUNT_ID} must be the number of an account.`,
    };
  const messages = place.messages(key);
  return {
    ok: true,
    access: {
      place,
      key,
      signs: signs.value,
      accountGiven: account !== undefined,
      messages:
        account === undefined
          ? messages
          : {
              ...messages,
              account: () =>
                Promise.resolve({ ok: true, value: Number(account) }),
            },
    },
  };
}

/** What follows the address of the host in a link. The host itself may lie below a folder. */
function pathOn(address: string, link: string): string | undefined {
  const [from, to] = [URL.parse(`${address}/`), URL.parse(link)];
  return from !== null &&
    to !== null &&
    from.origin === to.origin &&
    to.pathname.startsWith(from.pathname)
    ? to.pathname.slice(from.pathname.length)
    : undefined;
}
