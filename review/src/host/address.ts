import {
  readKey,
  readWebAddress,
  type Environment,
  type Key,
} from "../access/access.ts";
import type { PullRequestPlace } from "./code-host.ts";
import { onGitHub } from "./github.ts";
import { onGitLab } from "./gitlab.ts";

/** One pull request, and one key: whoever reads the code never holds the one that writes. */
export interface HostAccess {
  readonly place: PullRequestPlace;
  readonly key: Key;
}

const VARIABLES = {
  read: "VIZZORI_HOST_READ_TOKEN",
  write: "VIZZORI_HOST_WRITE_TOKEN",
} as const;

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
