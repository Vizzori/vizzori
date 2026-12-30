import { execFileSync, spawn } from "node:child_process";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import type { TestRepository } from "../think/repository.ts";
import { DIALECTS, type Dialect, type HostName } from "./dialects.ts";

/** One that can only read, and one that writes messages. A request with the wrong one is refused. */
export const READ_TOKEN = "host-read-token-of-the-test";
export const WRITE_TOKEN = "host-write-token-of-the-test";

export interface Comment {
  readonly id: number;
  readonly author: number;
  body: string;
}

/** The account of the write token, and somebody else. */
export const VIZZORI = 7;
export const STRANGER = 8;

export interface Labelled {
  readonly label: string;
  readonly account: string;
  readonly removed?: boolean;
}

/** What the server knows about its one pull request. A test may change it. */
export interface State {
  readonly comments: Comment[];
  /** So many comments came through the interface. */
  written: number;
  open: boolean;
  head: string;
  baseBranch: string;
  mainBranch: string;
  labels: readonly string[];
  /** Who set which label, and who took one away, the oldest first. */
  labelled: readonly Labelled[];
  fromFork: boolean | "gone";
  archived: boolean;
  /** What the token that writes may do, or nothing when the host does not say. */
  scopes: readonly string[] | undefined;
  /** Somebody may give it a new value. */
  writeToken: string;
  /** The keys of a program that is no person: the host does not tell whose they are. */
  tokenOfNobody: boolean;
  /** Git is sent to another address, where the same repository lies. */
  gitMoved: boolean;
}

export interface Asked {
  readonly method: string;
  readonly path: string;
  readonly token: string;
}

/** Answers in place of the server when it has something to say about this request. */
export type Trouble = (
  asked: Asked,
  /** Does what was asked. Whether its answer arrives is another matter. */
  carryOut: () => Reply,
) => Said | Promise<Said>;

type Said = Reply | "hang up" | undefined;

export interface Reply {
  readonly status: number;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface FakeHost {
  readonly url: string;
  /** What a person copies from the browser. */
  readonly link: string;
  readonly state: State;
  /** Everything but what git asked. */
  asked(): readonly Asked[];
  /** The tokens git came with. */
  fetched(): readonly string[];
  /** A pull request has a new head: the branch moved. */
  push(): string;
  trouble: Trouble;
}

/**
 * A code host with one repository and one pull request, number 12, from `my-branch` to `main`. It
 * speaks as GitHub or as GitLab, and lets git fetch from it. The git behind it is a real one.
 */
export async function startHost(
  name: HostName,
  repository: TestRepository,
): Promise<FakeHost> {
  const dialect = DIALECTS[name];
  const asked: Asked[] = [];
  const fetched: string[] = [];
  const push = (): string => {
    const head = repository.git("rev-parse", "my-branch");
    repository.git("update-ref", dialect.headRef, head);
    return head;
  };
  const state: State = {
    comments: [],
    written: 0,
    open: true,
    head: push(),
    baseBranch: "main",
    mainBranch: "main",
    labels: [],
    labelled: [],
    fromFork: false,
    archived: false,
    scopes: undefined,
    writeToken: WRITE_TOKEN,
    tokenOfNobody: false,
    gitMoved: false,
  };
  const host: { -readonly [Name in keyof FakeHost]: FakeHost[Name] } = {
    url: "",
    link: "",
    state,
    asked: () => [...asked],
    fetched: () => [...fetched],
    push: () => (state.head = push()),
    trouble: () => undefined,
  };
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "", host.url);
    if (url.pathname.startsWith("/elsewhere/")) {
      const rest = url.pathname.slice(`/elsewhere/${dialect.git}`.length);
      return serveGit(repository, { request, response, url, rest });
    }
    if (url.pathname.startsWith(`/${dialect.git}/`)) {
      const token = basicTokenOf(request);
      if (token !== READ_TOKEN)
        return void response
          .writeHead(401, { "www-authenticate": "Basic" })
          .end();
      fetched.push(token);
      if (state.gitMoved)
        return void response
          .writeHead(301, { location: `${host.url}/elsewhere${request.url}` })
          .end();
      const rest = url.pathname.slice(dialect.git.length + 1);
      return serveGit(repository, { request, response, url, rest });
    }
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    const answer = async (): Promise<void> => {
      const one: Asked = {
        method: request.method ?? "",
        path: url.pathname + url.search,
        token: dialect.tokenOf(request.headers),
      };
      asked.push(one);
      const text = Buffer.concat(chunks).toString("utf8");
      const carryOut = (): Reply =>
        answerOf(dialect, state, { ...one, url, body: bodyOf(text) });
      const trouble = await host.trouble(one, carryOut);
      if (trouble === "hang up") return void request.socket.destroy();
      send(response, trouble ?? carryOut());
    };
    request.on("end", () => void answer());
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("the host has no port");
  host.url = `http://127.0.0.1:${address.port}`;
  host.link = `${host.url}/${dialect.link}`;
  return host;
}

interface Request extends Asked {
  readonly url: URL;
  readonly body: string;
}

function answerOf(dialect: Dialect, state: State, request: Request): Reply {
  const { method, token, url, body } = request;
  const route = `${method} ${url.pathname}`;
  const writes = token === state.writeToken;
  if (!writes && token !== READ_TOKEN)
    return { status: 401, body: { message: "Bad credentials" } };
  if (route === `GET ${dialect.pullRequest}`)
    return { status: 200, body: dialect.showPullRequest(state) };
  if (route === `GET ${dialect.project}`)
    return {
      status: 200,
      body: {
        id: 3,
        default_branch: state.mainBranch,
        archived: state.archived,
      },
      headers: state.scopes === undefined ? {} : dialect.scopesIn(state.scopes),
    };
  if (route === `GET ${dialect.api}/personal_access_tokens/self`)
    return state.scopes === undefined
      ? { status: 404, body: { message: "404 Not found" } }
      : { status: 200, body: { id: 5, scopes: state.scopes } };
  if (route === `GET ${dialect.api}/user` && state.tokenOfNobody)
    return {
      status: 403,
      body: { message: "Resource not accessible by integration" },
    };
  if (route === `GET ${dialect.api}/user`)
    return { status: 200, body: { id: writes ? VIZZORI : 6, login: "it" } };
  if (route === `GET ${dialect.labelEvents}`)
    return {
      status: 200,
      // No order is promised, so this is the wrong one.
      body: state.labelled
        .map((one, at) => dialect.showLabelled(one, at + 1))
        .toReversed(),
    };
  if (route === `GET ${dialect.comments}`) return pageOf(dialect, state, url);
  if (!writes) return { status: 403, body: { message: "read only" } };
  if (isTooLong(body)) return TOO_LONG;
  if (route === `POST ${dialect.comments}`) {
    // Never one that was there before, also when that is gone.
    const id = 1_000 + state.written++;
    const comment = { id, author: VIZZORI, body };
    state.comments.push(comment);
    return { status: 201, body: dialect.showComment(comment) };
  }
  const [, id] =
    route
      .replace(/^DELETE /, `${dialect.change.method} `)
      .split(`${dialect.change.method} ${dialect.change.path}/`) ?? [];
  const comment = state.comments.find((one) => String(one.id) === id);
  if (comment === undefined)
    return { status: 404, body: { message: "Not Found" } };
  if (method === "DELETE") {
    state.comments.splice(state.comments.indexOf(comment), 1);
    return { status: 204, body: "" };
  }
  comment.body = body;
  return { status: 200, body: dialect.showComment(comment) };
}

/** Of GitHub. GitLab takes more, and a message that fits here fits there. */
const isTooLong = (body: string): boolean => body.length > 65_536;
const TOO_LONG: Reply = { status: 422, body: { message: "Body is too long" } };

/** Both hosts give thirty or twenty at a time, and at most a hundred. */
function pageOf(dialect: Dialect, state: State, url: URL): Reply {
  const size = Math.min(Number(url.searchParams.get("per_page") ?? 20), 100);
  const page = Number(url.searchParams.get("page") ?? 1);
  const all = dialect.inOrder(state.comments, url.searchParams);
  const last = Math.ceil(all.length / size);
  // It leads elsewhere on purpose: whoever follows it takes the token along.
  const next = `<http://127.0.0.1:9/next?page=${page + 1}>; rel="next"`;
  return {
    status: 200,
    body: all
      .slice((page - 1) * size, page * size)
      .map((one) => dialect.showComment(one)),
    headers: page < last ? { link: next } : {},
  };
}

function bodyOf(text: string): string {
  if (text === "") return "";
  const sent: unknown = JSON.parse(text);
  return typeof sent === "object" && sent !== null && "body" in sent
    ? String(sent.body)
    : "";
}

function send(response: ServerResponse, { status, body, headers }: Reply) {
  response
    .writeHead(status, { "content-type": "application/json", ...headers })
    .end(typeof body === "string" ? body : JSON.stringify(body ?? {}));
}

function basicTokenOf({ headers }: IncomingMessage): string {
  const [, encoded = ""] =
    /^Basic (.+)$/.exec(headers.authorization ?? "") ?? [];
  const [user = "", token = ""] = Buffer.from(encoded, "base64")
    .toString("utf8")
    .split(":");
  return user === "" ? "" : token;
}

let gitPrograms = "";

/** Git's own server program, as a web server starts it. */
function serveGit(
  repository: TestRepository,
  {
    request,
    response,
    url,
    rest,
  }: {
    readonly request: IncomingMessage;
    readonly response: ServerResponse;
    readonly url: URL;
    readonly rest: string;
  },
): void {
  gitPrograms ||= execFileSync("git", ["--exec-path"]).toString().trim();
  const child = spawn(join(gitPrograms, "git-http-backend"), {
    env: {
      PATH: process.env["PATH"] ?? "",
      GIT_PROJECT_ROOT: join(repository.folder, ".git"),
      GIT_HTTP_EXPORT_ALL: "1",
      PATH_INFO: rest,
      QUERY_STRING: url.search.slice(1),
      REQUEST_METHOD: request.method ?? "",
      CONTENT_TYPE: request.headers["content-type"] ?? "",
      HTTP_CONTENT_ENCODING: String(request.headers["content-encoding"] ?? ""),
      GIT_PROTOCOL: String(request.headers["git-protocol"] ?? ""),
    },
    stdio: ["pipe", "pipe", "ignore"],
  });
  request.pipe(child.stdin);
  const chunks: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
  child.on("close", () => {
    const all = Buffer.concat(chunks);
    const end = all.indexOf("\r\n\r\n");
    const headers = all
      .subarray(0, end)
      .toString("utf8")
      .split("\r\n")
      .map((line) => line.split(": "))
      .filter((pair): pair is [string, string] => pair.length === 2);
    const { Status = "200", ...others } = Object.fromEntries(headers);
    response
      .writeHead(Number.parseInt(Status, 10), others)
      .end(all.subarray(end + 4));
  });
}
