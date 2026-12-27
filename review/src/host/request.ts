import { setTimeout as wait } from "node:timers/promises";
import type { Key } from "../access/access.ts";
import { atLeast, WHOLE_NUMBER, type Check } from "../shape/shape.ts";

const TIME_LIMIT_MS = 30_000;
const PAUSES_MS = [1_000, 3_000];
const MAX_DETAIL = 500;

export interface HostProblem {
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

export type HostAnswer<T> =
  { readonly ok: true; readonly value: T } | HostProblem;

/** The programming interface of a host, and what opens it. */
export interface Api {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly key: Key;
}

export interface Request {
  readonly method: "GET" | "POST" | "PATCH" | "PUT";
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
): Promise<HostAnswer<{ readonly said: T; readonly more: boolean }>> {
  const failed = (
    reason: HostProblem["reason"],
    detail: string,
  ): HostProblem => ({
    ok: false,
    reason,
    detail: key.hideIn(detail).slice(0, MAX_DETAIL),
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
    if (!response.ok)
      return failed(reasonOf(response.status), `${response.status} ${text}`);
    const said = parse(text);
    if (!expected.holds(said))
      return failed("answer unreadable", `not ${expected.called}`);
    const more = /;\s*rel="?next"?/.test(response.headers.get("link") ?? "");
    return { ok: true, value: { said, more } };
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

function reasonOf(status: number): HostProblem["reason"] {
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

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Undefined fits no check, so the answer counts as unreadable.
    return undefined;
  }
}

/** Does the work again when no answer came. It must be work that may be done twice. */
export async function patiently<T>(
  work: () => Promise<HostAnswer<T>>,
  signal: AbortSignal,
): Promise<HostAnswer<T>> {
  for (const pause of PAUSES_MS) {
    const answer = await work();
    if (answer.ok || answer.reason !== "no answer") return answer;
    await wait(pause, undefined, { signal }).catch(() => {
      // Only a stop ends the pause early, and the next request says so.
    });
  }
  return work();
}
