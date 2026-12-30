import type { Key } from "../access/access.ts";
import {
  atLeast,
  listOf,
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
} from "./code-host.ts";
import {
  ask,
  askForId,
  deleteAt,
  lastEvent,
  WITH_ID,
  type Api,
} from "./request.ts";

const MERGE_REQUEST = atLeast({
  state: TEXT,
  sha: COMMIT,
  target_branch: BRANCH,
  labels: listOf(TEXT),
  // Nothing when the fork is gone.
  source_project_id: orNull(WHOLE_NUMBER),
  target_project_id: WHOLE_NUMBER,
});
const LABEL_EVENTS = listOf(
  atLeast({
    id: WHOLE_NUMBER,
    action: TEXT,
    user: orNull(atLeast({ username: TEXT })),
    // Nothing when somebody deleted the label since.
    label: orNull(atLeast({ name: TEXT })),
  }),
);
const TOKEN = atLeast({ scopes: listOf(TEXT) });
const ARCHIVED = atLeast({ archived: YES_OR_NO });
const PROJECT = atLeast({ default_branch: BRANCH });
const NOTES = listOf(
  atLeast({ id: WHOLE_NUMBER, author: WITH_ID, body: TEXT }),
);

/**
 * Source: https://docs.gitlab.com/api (merge_requests, notes, projects, resource_label_events,
 * users), read on 2026-12-28 and 2026-12-30. A project
 * may lie in groups within groups, and its whole path, encoded, stands for its number.
 */
export const onGitLab: FindPullRequest = (host, path) => {
  const [, project, digits] =
    /^((?:[\w.-]+\/)+[\w.-]+)\/-\/merge_requests\/([1-9]\d{0,8})(?:\/|$)/.exec(
      path,
    ) ?? [];
  if (project === undefined) return undefined;
  const number = Number(digits);
  const projectPath = `/projects/${encodeURIComponent(project)}`;
  const mergeRequest = `${projectPath}/merge_requests/${number}`;
  const apiFor = (key: Key): Api => ({
    url: `${host}/api/v4`,
    headers: { "private-token": key.reveal() },
    key,
  });
  return {
    project,
    number,
    code: {
      url: `${host}/${project}.git`,
      headRef: `refs/merge-requests/${number}/head`,
    },
    async read(key, signal) {
      const api = apiFor(key);
      const get = (path: string) => ({ method: "GET", path }) as const;
      const [answer, about] = await Promise.all([
        ask(api, get(mergeRequest), MERGE_REQUEST, signal),
        // The merge request itself does not say which branch is the default one.
        ask(api, get(projectPath), PROJECT, signal),
      ]);
      if (!answer.ok) return answer;
      if (!about.ok) return about;
      const { source_project_id, target_project_id } = answer.value.said;
      const { state, sha, target_branch, labels } = answer.value.said;
      const value = {
        open: state === "opened",
        head: sha,
        baseBranch: target_branch,
        mainBranch: about.value.said.default_branch,
        labels,
        fromFork: source_project_id !== target_project_id,
      };
      return { ok: true, value };
    },
    async whoLabelled(key, wanted, signal) {
      const last = await lastEvent(
        apiFor(key),
        `${mergeRequest}/resource_label_events`,
        {
          list: LABEL_EVENTS,
          isMeant: ({ action, label }) =>
            action === "add" &&
            label?.name.toLowerCase() === wanted.toLowerCase(),
        },
        signal,
      );
      return last.ok ? { ok: true, value: last.value?.user?.username } : last;
    },
    messages: (key) => ({
      ...messagesOf(
        { projectPath, notes: `${mergeRequest}/notes` },
        apiFor(key),
      ),
      linkTo: (id) =>
        `${host}/${project}/-/merge_requests/${number}#note_${id}`,
    }),
    linkToLines: ({ commit, path: file, from, to }) =>
      `${host}/${project}/-/blob/${commit}/${pathInLink(file)}#L${from}${from === to ? "" : `-${to}`}`,
  };
};

function messagesOf(
  {
    projectPath,
    notes,
  }: { readonly projectPath: string; readonly notes: string },
  api: Api,
): Omit<Messages, "linkTo"> {
  return {
    account: (signal) =>
      askForId(api, { method: "GET", path: "/user" }, signal),
    async rights(signal) {
      const get = (path: string) => ({ method: "GET", path }) as const;
      const [token, about] = await Promise.all([
        ask(api, get("/personal_access_tokens/self"), TOKEN, signal),
        ask(api, get(projectPath), ARCHIVED, signal),
      ]);
      if (!about.ok) return about;
      if (about.value.said.archived)
        return {
          ok: true,
          value: { missing: "the project is archived.", tooMuch: [] },
        };
      if (!token.ok) return token;
      const { scopes } = token.value.said;
      return {
        ok: true,
        value: {
          // It covers a merge as well, and GitLab has none that is only for comments.
          missing: scopes.includes("api")
            ? undefined
            : "the token does not have the scope api.",
          tooMuch: scopes.filter(
            (scope) => scope !== "api" && !scope.startsWith("read_"),
          ),
        },
      };
    },
    async page(page, signal) {
      // The newest come first, unless somebody asks for the oldest.
      const path = `${notes}?sort=asc&per_page=100&page=${page}`;
      const answer = await ask(api, { method: "GET", path }, NOTES, signal);
      if (!answer.ok) return answer;
      const { said, more } = answer.value;
      const list = said.map(({ id, author, body }) => ({
        id,
        author: author.id,
        body,
      }));
      return { ok: true, value: { comments: list, more } };
    },
    write(text, signal) {
      const body = { body: text.reveal() };
      return askForId(api, { method: "POST", path: notes, body }, signal);
    },
    change(id, text, signal) {
      const body = { body: text.reveal() };
      const path = `${notes}/${id}`;
      return askForId(api, { method: "PUT", path, body }, signal);
    },
    remove: (id, signal) => deleteAt(api, `${notes}/${id}`, signal),
  };
}
