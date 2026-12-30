import type { IncomingHttpHeaders } from "node:http";
import type { Comment, Labelled, State } from "./fake-host.ts";

export const HOSTS = ["GitHub", "GitLab"] as const;
export type HostName = (typeof HOSTS)[number];

/** How one host calls what both have. Paths begin at the root of the server. */
export interface Dialect {
  readonly link: string;
  /** What git fetches from, and the name under which the host keeps the head. */
  readonly git: string;
  readonly headRef: string;
  readonly api: string;
  readonly project: string;
  readonly pullRequest: string;
  readonly comments: string;
  readonly labelEvents: string;
  readonly change: { readonly method: string; readonly path: string };
  tokenOf(headers: IncomingHttpHeaders): string;
  /** GitHub says in a header what a classic token may do. */
  scopesIn(scopes: readonly string[]): Readonly<Record<string, string>>;
  showPullRequest(state: State): object;
  showComment(comment: Comment): object;
  showLabelled(one: Labelled, id: number): object;
  inOrder(all: readonly Comment[], asked: URLSearchParams): readonly Comment[];
}

/**
 * Written from the documentation, read on 2026-12-28: docs.github.com/en/rest (issues/comments,
 * pulls/pulls, users/users) and docs.gitlab.com/api (notes, merge_requests, projects, users). An answer has a
 * few fields more than we read, as a real one has many.
 */
export const DIALECTS: Readonly<Record<HostName, Dialect>> = {
  GitHub: {
    link: "shop/till/pull/12",
    git: "shop/till.git",
    headRef: "refs/pull/12/head",
    api: "/api/v3",
    project: "/api/v3/repos/shop/till",
    pullRequest: "/api/v3/repos/shop/till/pulls/12",
    comments: "/api/v3/repos/shop/till/issues/12/comments",
    labelEvents: "/api/v3/repos/shop/till/issues/12/events",
    change: {
      method: "PATCH",
      path: "/api/v3/repos/shop/till/issues/comments",
    },
    tokenOf: ({ authorization = "" }) => authorization.replace(/^Bearer /, ""),
    scopesIn: (scopes) => ({ "x-oauth-scopes": scopes.join(", ") }),
    showPullRequest: ({
      open,
      head,
      baseBranch,
      mainBranch,
      labels,
      fromFork,
    }) => ({
      number: 12,
      state: open ? "open" : "closed",
      title: "Divide",
      labels: labels.map((name, at) => ({ id: at, name, color: "ededed" })),
      head: {
        ref: "my-branch",
        sha: head,
        repo: fromFork === "gone" ? null : { id: fromFork ? 4 : 3 },
      },
      base: {
        ref: baseBranch,
        sha: "0".repeat(40),
        repo: { id: 3, default_branch: mainBranch },
      },
    }),
    showComment: ({ id, author, body }) => ({
      id,
      body,
      user: { id: author, login: `user-${author}` },
      html_url: `https://github.example/shop/till/pull/12#issuecomment-${id}`,
    }),
    showLabelled: ({ label, account, removed = false }, id) => ({
      id,
      event: removed ? "unlabeled" : "labeled",
      actor: { id: 9, login: account },
      label: { name: label, color: "ededed" },
    }),
    // Always by the number, the oldest first.
    inOrder: (all) => all,
  },
  GitLab: {
    link: "group/shop/till/-/merge_requests/12",
    git: "group/shop/till.git",
    headRef: "refs/merge-requests/12/head",
    api: "/api/v4",
    project: "/api/v4/projects/group%2Fshop%2Ftill",
    pullRequest: "/api/v4/projects/group%2Fshop%2Ftill/merge_requests/12",
    comments: "/api/v4/projects/group%2Fshop%2Ftill/merge_requests/12/notes",
    labelEvents:
      "/api/v4/projects/group%2Fshop%2Ftill/merge_requests/12/resource_label_events",
    change: {
      method: "PUT",
      path: "/api/v4/projects/group%2Fshop%2Ftill/merge_requests/12/notes",
    },
    tokenOf: (headers) => String(headers["private-token"] ?? ""),
    scopesIn: () => ({}),
    showPullRequest: ({ open, head, baseBranch, labels, fromFork }) => ({
      iid: 12,
      state: open ? "opened" : "merged",
      title: "Divide",
      sha: head,
      source_branch: "my-branch",
      target_branch: baseBranch,
      source_project_id: fromFork === "gone" ? null : fromFork ? 4 : 3,
      target_project_id: 3,
      labels,
    }),
    showComment: ({ id, author, body }) => ({
      id,
      body,
      system: false,
      author: { id: author, username: `user-${author}` },
    }),
    showLabelled: ({ label, account, removed = false }, id) => ({
      id,
      action: removed ? "remove" : "add",
      user: { id: 9, username: account },
      label: { id: 3, name: label },
    }),
    // The newest first, unless the oldest are asked for.
    inOrder: (all, asked) =>
      asked.get("sort") === "asc" ? all : all.toReversed(),
  },
};
