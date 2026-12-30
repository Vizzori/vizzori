import type { Key } from "../access/access.ts";
import {
  atLeast,
  listOf,
  maybe,
  orNull,
  TEXT,
  WHOLE_NUMBER,
  YES_OR_NO,
} from "../shape/shape.ts";
import {
  BRANCH,
  COMMIT,
  pathInLink,
  type FindPullRequest,
  type Messages,
  type Rights,
} from "./code-host.ts";
import {
  ask,
  askForId,
  deleteAt,
  lastEvent,
  WITH_ID,
  type Api,
} from "./request.ts";

const PULL_REQUEST = atLeast({
  state: TEXT,
  // Nothing when the fork is gone.
  head: atLeast({ sha: COMMIT, repo: orNull(WITH_ID) }),
  base: atLeast({
    ref: BRANCH,
    repo: atLeast({ id: WHOLE_NUMBER, default_branch: BRANCH }),
  }),
  labels: listOf(atLeast({ name: TEXT })),
});
const EVENTS = listOf(
  atLeast({
    id: WHOLE_NUMBER,
    event: TEXT,
    actor: maybe(orNull(atLeast({ login: TEXT }))),
    label: maybe(atLeast({ name: TEXT })),
  }),
);
const REPOSITORY = atLeast({ archived: YES_OR_NO });
const COMMENTS = listOf(
  atLeast({
    id: WHOLE_NUMBER,
    user: orNull(WITH_ID),
    body: TEXT,
  }),
);

/** Source: https://docs.github.com/en/rest (pulls, issues/comments, issues/events, users), read on
 * 2026-12-28 and 2026-12-30. */
export const onGitHub: FindPullRequest = (host, path) => {
  const [, project, digits] =
    /^([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d{0,8})(?:\/|$)/.exec(path) ?? [];
  if (project === undefined) return undefined;
  const number = Number(digits);
  const apiFor = (key: Key): Api => ({
    url: apiOf(host),
    headers: headersFor(key),
    key,
  });
  return {
    project,
    number,
    code: {
      url: `${host}/${project}.git`,
      headRef: `refs/pull/${number}/head`,
    },
    async read(key, signal) {
      const request = {
        method: "GET",
        path: `/repos/${project}/pulls/${number}`,
      } as const;
      const answer = await ask(apiFor(key), request, PULL_REQUEST, signal);
      if (!answer.ok) return answer;
      const { state, head, base, labels } = answer.value.said;
      const value = {
        open: state === "open",
        head: head.sha,
        baseBranch: base.ref,
        mainBranch: base.repo.default_branch,
        labels: labels.map(({ name }) => name),
        fromFork: head.repo?.id !== base.repo.id,
      };
      return { ok: true, value };
    },
    async whoLabelled(key, wanted, signal) {
      const last = await lastEvent(
        apiFor(key),
        `/repos/${project}/issues/${number}/events`,
        {
          list: EVENTS,
          isMeant: ({ event, label }) =>
            event === "labeled" &&
            label?.name.toLowerCase() === wanted.toLowerCase(),
        },
        signal,
      );
      return last.ok ? { ok: true, value: last.value?.actor?.login } : last;
    },
    messages: (key) => ({
      ...messagesOf({ project, number }, apiFor(key)),
      linkTo: (id) => `${host}/${project}/pull/${number}#issuecomment-${id}`,
    }),
    linkToLines: ({ commit, path: file, from, to }) =>
      `${host}/${project}/blob/${commit}/${pathInLink(file)}#L${from}${from === to ? "" : `-L${to}`}`,
  };
};

/**
 * GitHub itself has its programming interface elsewhere, and so has a company that GitHub gave an
 * address of its own. A server of a company has it below its address.
 */
export function apiOf(host: string): string {
  const { hostname } = new URL(host);
  return hostname === "github.com" || hostname.endsWith(".ghe.com")
    ? `https://api.${hostname}`
    : `${host}/api/v3`;
}

/**
 * Only a classic token says what it may do. It writes a comment with one of two rights, and there is
 * none in it that is only for comments.
 */
function rightsOf(archived: boolean, scopes: string | null): Rights {
  if (archived) return { missing: "the repository is archived.", tooMuch: [] };
  if (scopes === null) return { missing: undefined, tooMuch: undefined };
  const all = scopes
    .split(",")
    .map((scope) => scope.trim())
    .filter((scope) => scope !== "");
  const writes = all.some((scope) => /^(public_)?repo$/.test(scope));
  return {
    missing: writes
      ? undefined
      : "the token has neither the right repo nor public_repo.",
    tooMuch: all.filter((scope) => !scope.startsWith("read:")),
  };
}

const headersFor = (key: Key): Api["headers"] => ({
  accept: "application/vnd.github+json",
  authorization: `Bearer ${key.reveal()}`,
  // Not the newest one: a server of a company may not know that yet.
  "x-github-api-version": "2022-11-28",
});

function messagesOf(
  { project, number }: { readonly project: string; readonly number: number },
  api: Api,
): Omit<Messages, "linkTo"> {
  // A pull request is an issue here, too, and a comment on none of its lines belongs to the issue.
  const issues = `/repos/${project}/issues`;
  const comments = `${issues}/${number}/comments`;
  return {
    account: (signal) =>
      askForId(api, { method: "GET", path: "/user" }, signal),
    async rights(signal) {
      const request = { method: "GET", path: `/repos/${project}` } as const;
      const answer = await ask(api, request, REPOSITORY, signal);
      if (!answer.ok) return answer;
      const { said, headers } = answer.value;
      return {
        ok: true,
        value: rightsOf(said.archived, headers.get("x-oauth-scopes")),
      };
    },
    async page(page, signal) {
      const path = `${comments}?per_page=100&page=${page}`;
      const answer = await ask(api, { method: "GET", path }, COMMENTS, signal);
      if (!answer.ok) return answer;
      const { said, more } = answer.value;
      const list = said.map(({ id, user, body }) => ({
        id,
        author: user?.id,
        body,
      }));
      return { ok: true, value: { comments: list, more } };
    },
    write(text, signal) {
      const body = { body: text.reveal() };
      return askForId(api, { method: "POST", path: comments, body }, signal);
    },
    change(id, text, signal) {
      const body = { body: text.reveal() };
      const path = `${issues}/comments/${id}`;
      return askForId(api, { method: "PATCH", path, body }, signal);
    },
    remove: (id, signal) => deleteAt(api, `${issues}/comments/${id}`, signal),
  };
}
