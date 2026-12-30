import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { Key } from "../../access/access.ts";
import { alone, type IsOurs } from "../kept/lock.ts";
import { markFetched } from "../kept/marks.ts";
import { atBench, readNames, takeIn, type GitIn } from "../kept/store.ts";
import { GitFailure, runGit, type GitProgram } from "../process.ts";
import { endedOf } from "../snapshot.ts";
import { FETCH_MINUTES, wayTo } from "./outside.ts";

export interface Remote {
  readonly url: string;
  readonly key: Key;
}

export interface FetchPlace {
  readonly folder: string;
  readonly program: GitProgram;
}

export type Fetched =
  { readonly ok: true } | { readonly ok: false; readonly detail: string };

/** Each name there, with the name it gets here. */
export type Names = readonly (readonly [string, string])[];

/**
 * Brings commits into a bare repository of our own, which is made when it is not there. Nothing is
 * checked out, and nothing of what comes is run: no hook, no filter, no submodule.
 *
 * One at a time for each folder. Reviews of one project may start together, and the second one needs
 * little of what the first one brings.
 */
export async function fetchInto(
  place: FetchPlace,
  remote: Remote,
  names: Names,
  signal: AbortSignal,
): Promise<Fetched> {
  const { folder, program } = place;
  const { fetchLimitMs } = program.outside;
  // Code of a repository that may be private. It is for the person who ran the review.
  await mkdir(dirname(folder), { recursive: true, mode: 0o700 });
  const done = await alone(folder, fetchLimitMs, signal, (isOurs) =>
    fetchAlone({ ...place, isOurs }, remote, names, signal),
  );
  return done.held
    ? done.value
    : {
        ok: false,
        detail: `other reviews were fetching the code of this project for ${minutes(fetchLimitMs)}.`,
      };
}

async function fetchAlone(
  { folder, program, isOurs }: FetchPlace & { readonly isOurs: IsOurs },
  { url, key }: Remote,
  names: Names,
  signal: AbortSignal,
): Promise<Fetched> {
  const { noProxy, fetchLimitMs } = program.outside;
  const failed = (detail: string): Fetched => ({
    ok: false,
    detail: key.hideIn(detail),
  });
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const secretSettings = {
    [`http.${url}.extraHeader`]: headerFor(key),
    ...(await wayTo(url, program.outside, folder)),
  };
  const git: GitIn = (where, ...args) =>
    runGit(
      {
        program: { ...program, timeLimitMs: fetchLimitMs },
        folder: where,
        args: [...safeSettings(folder), ...args],
        maxBytes: 100_000,
        secretSettings,
        noProxy,
      },
      signal,
    );
  try {
    return await atBench(folder, git, async (bench): Promise<Fetched> => {
      const answer = await git(
        bench,
        "--git-dir=.",
        "fetch",
        "--quiet",
        "--force",
        "--no-tags",
        "--no-recurse-submodules",
        "--no-write-fetch-head",
        url,
        ...names.map(([there, here]) => `${there}:${here}`),
      );
      if (answer.kind === "too slow")
        return failed(
          `it took longer than ${minutes(fetchLimitMs)}. ${FETCH_MINUTES} can give it more.`,
        );
      const { exit, err } = endedOf(answer);
      if (exit !== 0) return failed(err);
      const came = await readNames(bench, git);
      if (!(await isOurs()))
        return failed(
          "this process stood still for more than a minute, and another review took over.",
        );
      await takeIn(bench, folder, came);
      await markFetched(folder, [...came.keys()]);
      return { ok: true };
    });
  } catch (error) {
    if (signal.aborted || error instanceof GitFailure) throw error;
    // Such as a disk that is full.
    return failed(error instanceof Error ? error.message : String(error));
  }
}

const minutes = (ms: number): string =>
  `${ms / 60_000} ${ms === 60_000 ? "minute" : "minutes"}`;

/** For git in the folder of the code: it runs nothing that lies there, and tidies up only when told. */
export function safeSettings(folder: string): readonly string[] {
  return Object.entries({
    // Below a file there is no hook, and this file is ours. On Windows /dev/null/ is a folder on
    // the drive, where another account may put one.
    "core.hooksPath": resolve(folder, "HEAD"),
    // A server that sends nothing for five minutes. When git is killed, this also ends the program
    // that git started to talk to it.
    "http.lowSpeedLimit": "1",
    "http.lowSpeedTime": "300",
    // Git writes a small fetch as single files otherwise, and we take over packs.
    "fetch.unpackLimit": "1",
    "gc.auto": "0",
    "maintenance.auto": "false",
    // The key goes to the address we know, never to one the other side names.
    "http.followRedirects": "false",
    "protocol.allow": "never",
    "protocol.http.allow": "always",
    "protocol.https.allow": "always",
    // One by one, too: a setting of the folder that names one of them would win over "never" for all.
    "protocol.ext.allow": "never",
    "protocol.file.allow": "never",
    "protocol.git.allow": "never",
    "protocol.ssh.allow": "never",
  }).flatMap(([name, value]) => ["-c", `${name}=${value}`]);
}

/**
 * GitHub wants this name before a token, and GitLab takes any.
 * Source: https://docs.gitlab.com/user/profile/personal_access_tokens/, read on 2026-12-28.
 */
function headerFor(key: Key): string {
  const both = Buffer.from(`x-access-token:${key.reveal()}`).toString("base64");
  return `Authorization: Basic ${both}`;
}
