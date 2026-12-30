import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import type { Key } from "../../access/access.ts";
import { runGit, type GitProgram } from "../process.ts";
import { endedOf } from "../snapshot.ts";
import { wayTo } from "./outside.ts";

/** The first time, a whole repository comes. */
const TIME_LIMIT_MS = 10 * 60_000;

export interface Remote {
  readonly url: string;
  readonly key: Key;
}

/**
 * Brings commits into a bare repository of our own, which is made when it is not there. Nothing is
 * checked out, and nothing of what comes is run: no hook, no filter, no submodule.
 */
export async function fetchInto(
  {
    folder,
    program,
  }: { readonly folder: string; readonly program: GitProgram },
  { url, key }: Remote,
  /** Each name there, with the name it gets here. */
  names: readonly (readonly [string, string])[],
  signal: AbortSignal,
): Promise<
  { readonly ok: true } | { readonly ok: false; readonly detail: string }
> {
  // Code of a repository that may be private. It is for the person who ran the review.
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const calls = [
    // An empty template: without it the hooks installed on this computer would come along.
    ["init", "--quiet", "--bare", "--template=", "."],
    [
      "--git-dir=.",
      ...settings({
        // Below a file there is no hook, and this file is ours. On Windows /dev/null/ is a folder on
        // the drive, where another account may put one.
        "core.hooksPath": resolve(folder, "HEAD"),
        "gc.auto": "0",
        "maintenance.auto": "false",
        // The key goes to the address we know, never to one the other side names.
        "http.followRedirects": "false",
        "protocol.allow": "never",
        "protocol.http.allow": "always",
        "protocol.https.allow": "always",
      }),
      "fetch",
      "--quiet",
      "--force",
      "--no-tags",
      "--no-recurse-submodules",
      "--no-write-fetch-head",
      url,
      ...names.map(([there, here]) => `${there}:${here}`),
    ],
  ];
  const slow = { ...program, timeLimitMs: TIME_LIMIT_MS };
  const secretSettings = {
    [`http.${url}.extraHeader`]: headerFor(key),
    ...(await wayTo(url, program.outside, folder)),
  };
  const { noProxy } = program.outside;
  for (const args of calls) {
    const { exit, err } = endedOf(
      await runGit(
        {
          program: slow,
          folder,
          args,
          maxBytes: 100_000,
          secretSettings,
          noProxy,
        },
        signal,
      ),
    );
    if (exit !== 0) return { ok: false, detail: key.hideIn(err) };
  }
  return { ok: true };
}

const settings = (all: Readonly<Record<string, string>>): readonly string[] =>
  Object.entries(all).flatMap(([name, value]) => ["-c", `${name}=${value}`]);

/**
 * GitHub wants this name before a token, and GitLab takes any.
 * Source: https://docs.gitlab.com/user/profile/personal_access_tokens/, read on 2026-12-28.
 */
function headerFor(key: Key): string {
  const both = Buffer.from(`x-access-token:${key.reveal()}`).toString("base64");
  return `Authorization: Basic ${both}`;
}
