import { setTimeout as wait } from "node:timers/promises";
import type { Key } from "../access/access.ts";
import type { OwnPauses } from "../pause/own.ts";
import { pauseFor, readRetryAfter, type OnPause } from "../pause/pause.ts";
import {
  atLeast,
  parseJson,
  WHOLE_NUMBER,
  type Check,
} from "../shape/shape.ts";

const TIME_LIMIT_MS = 30_000;
/** For a host that gets too many requests, and does not say how long to wait. GitHub wants a minute. */
const UNKNOWN_PAUSE_MS = 60_000;
const MIN_PAUSE_MS = 1_000;
/** All pauses together that a host may ask for before we give up. */
const LONGEST_WAIT_MS = 5 * 60_000;
const MAX_DETAIL = 500;

export type HostProblem = Refusal | AskedTooOften;

interface Refusal {
  readonly ok: false;
  readonly reason:
    | "no answer"
    | "token not accepted"
    | "not allowed"
    | "not found"
    | "moved"
    | "refused"
    | "answer unreadable"
    | "stopped";
  /** What the other side said, for a person. */
  readonly detail: string;
}

interface AskedTooOften {
  readonly key: Key;
  readonly ok: false;
  readonly reason: "asked too often";
  readonly detail: string;
  readonly pauseMs: number;
}

export type HostAnswer<T> =
  { readonly ok: true; readonly value: T } | HostProblem;

/** The programming interface of a host, and what opens it. */
export interface Api {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly key: Key;
}

export interface Request {
  readonly method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  readonly path: string;
  readonly body?: object;
}

/**
 * Sends one request, once. The answer also says whether a list goes on.
 *
 * It goes where we say and nowhere else: a redirect would take the token along, and so would an
 * address from an answer.
 */
export async function ask<T>(
  { url, headers, key }: Api,
  { method, path, body }: Request,
  expected: Check<T>,
  signal: AbortSignal,
): Promise<
  HostAnswer<{
    readonly said: T;
    readonly more: boolean;
    readonly headers: Headers;
  }>
> {
  const shown = (detail: string): string =>
    key.hideIn(detail).slice(0, MAX_DETAIL);
  const failed = (reason: Refusal["reason"], detail: string): Refusal => ({
    ok: false,
    reason,
    detail: shown(detail),
  });
  try {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        "user-agent": "vizzori",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIME_LIMIT_MS)]),
    });
    const text = await response.text();
    if (!response.ok) {
      const detail = `${response.status} ${text}`;
      const pauseMs = pauseAskedBy(response, text);
      return pauseMs === undefined
        ? failed(reasonOf(response.status), detail)
        : {
            ok: false,
            reason: "asked too often",
            key,
            detail: shown(detail),
            pauseMs,
          };
    }
    const said = parseJson(text);
    if (!expected.holds(said))
      return failed("answer unreadable", `not ${expected.called}`);
    const more = /;\s*rel="?next"?/.test(response.headers.get("link") ?? "");
    return { ok: true, value: { said, more, headers: response.headers } };
  } catch (error) {
    if (signal.aborted) return failed("stopped", "");
    // The connection broke, or nothing came in time. The cause says which.
    const cause = error instanceof Error ? (error.cause ?? error) : error;
    return failed(
      "no answer",
      cause instanceof Error ? cause.message : String(cause),
    );
  }
}

/** An answer to this has nothing in it. */
const NOTHING: Check<unknown> = {
  called: "nothing",
  holds: (value): value is unknown => value !== null,
};

/** Afterwards it is not there. It may have been gone before: the last attempt had no answer. */
export async function deleteAt(
  api: Api,
  path: string,
  signal: AbortSignal,
): Promise<HostAnswer<undefined>> {
  const answer = await ask(api, { method: "DELETE", path }, NOTHING, signal);
  return answer.ok || answer.reason === "not found"
    ? { ok: true, value: undefined }
    : answer;
}

const MOST_PAGES = 20;

/** The last one in a list that is meant. No host says in which order its events come. */
export async function lastEvent<T extends { readonly id: number }>(
  api: Api,
  path: string,
  {
    list,
    isMeant,
  }: {
    readonly list: Check<readonly T[]>;
    readonly isMeant: (one: T) => boolean;
  },
  signal: AbortSignal,
): Promise<HostAnswer<T | undefined>> {
  let last: T | undefined;
  for (let page = 1; page <= MOST_PAGES; page++) {
    const request = {
      method: "GET",
      path: `${path}?per_page=100&page=${page}`,
    } as const;
    const answer = await ask(api, request, list, signal);
    if (!answer.ok) return answer;
    for (const one of answer.value.said)
      if (isMeant(one) && one.id > (last?.id ?? 0)) last = one;
    if (!answer.value.more) return { ok: true, value: last };
  }
  // The newest may be further on, and a wrong name is worse than none.
  return { ok: true, value: undefined };
}

export const WITH_ID = atLeast({ id: WHOLE_NUMBER });

/** For a request of whose answer only the number matters: of an account, or of what was written. */
export async function askForId(
  api: Api,
  request: Request,
  signal: AbortSignal,
): Promise<HostAnswer<number>> {
  const answer = await ask(api, request, WITH_ID, signal);
  return answer.ok ? { ok: true, value: answer.value.said.id } : answer;
}

/**
 * How long the host wants to be left alone, if this is what it says. GitLab answers with 429. GitHub
 * takes 403 as well, which else means that the token may not do this.
 *
 * Sources, read on 2026-12-28:
 * https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
 * https://docs.gitlab.com/administration/settings/user_and_ip_rate_limits/
 */
function pauseAskedBy(
  { status, headers }: Response,
  text: string,
): number | undefined {
  if (status !== 403 && status !== 429 && status < 500) return undefined;
  const asked = readRetryAfter(headers);
  if (asked !== undefined) return asked;
  if (status >= 500) return undefined;
  const reset = Number(headers.get("x-ratelimit-reset"));
  if (headers.get("x-ratelimit-remaining") === "0" && reset > 0)
    return Math.max(0, reset * 1_000 - Date.now());
  return status === 429 || /rate limit/i.test(text)
    ? UNKNOWN_PAUSE_MS
    : undefined;
}

function reasonOf(status: number): Refusal["reason"] {
  if (status >= 500) return "no answer";
  if (status < 400) return "moved";
  switch (status) {
    case 401:
      return "token not accepted";
    case 403:
      return "not allowed";
    case 404:
      return "not found";
    default:
      return "refused";
  }
}

/** What ends the waiting for a host, and who hears of it. */
export interface Patience {
  readonly signal: AbortSignal;
  readonly onPause: OnPause;
  readonly pauses: OwnPauses;
}

/**
 * Does the work again when no answer came, or after the pause the host wants. It must be work that
 * may be done twice.
 */
export async function patiently<T>(
  work: () => Promise<HostAnswer<T>>,
  { signal, onPause, pauses: own }: Patience,
): Promise<HostAnswer<T>> {
  const pauses = own.noAnswer.values();
  let askedMs = 0;
  let waitedMs = 0;
  for (;;) {
    const answer = await work();
    if (answer.ok) return answer;
    let pause: number | undefined;
    if (answer.reason === "no answer") pause = pauses.next().value;
    if (answer.reason === "asked too often") {
      // Whoever is refused once more came too early, whatever it was told.
      askedMs = Math.max(answer.pauseMs, askedMs * 2, MIN_PAUSE_MS);
      onPause(pauseFor("the code host", askedMs, answer.key));
      waitedMs += askedMs;
      if (waitedMs <= LONGEST_WAIT_MS) pause = askedMs;
    }
    if (pause === undefined) return answer;
    await wait(pause, undefined, { signal }).catch(() => {
      // Only a stop ends the pause early, and the next request says so.
    });
  }
}
