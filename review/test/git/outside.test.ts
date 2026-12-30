import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import {
  createServer,
  request as ask,
  type RequestListener,
  type Server,
} from "node:http";
import { createServer as createSafeServer } from "node:https";
import { connect } from "node:net";
import { delimiter, dirname, join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { Key, neverByProxyHere } from "../../src/access/access.ts";
import { fetchInto } from "../../src/git/remote/fetch.ts";
import { readOutside } from "../../src/git/remote/outside.ts";
import { divides, emptyFolder, findings, start } from "../command/command.ts";
import { DIALECTS } from "../host/dialects.ts";
import { READ_TOKEN, startHost } from "../host/fake-host.ts";
import { pullRequestDesk } from "../host/pull-request-desk.ts";
import { GIT } from "../think/repository.ts";

async function portOf(server: Server): Promise<number> {
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("port");
  return address.port;
}

/** Hands every request on to a server, whatever host it names, and notes who asked for what. */
function passOn(to: string, seen: string[]): RequestListener {
  return (request, response) => {
    const { method, headers, url = "" } = request;
    seen.push(`${headers["user-agent"]} ${url}`);
    const { pathname, search } = new URL(url, to);
    const next = ask(new URL(pathname + search, to), { method, headers });
    next.on("response", (answer) => {
      response.writeHead(answer.statusCode ?? 500, answer.headers);
      answer.pipe(response);
    });
    request.pipe(next);
  };
}

/** The proxy of a company. It is the only one that knows where the host is. */
async function startProxy(to: string): Promise<{
  readonly url: string;
  readonly seen: readonly string[];
}> {
  const seen: string[] = [];
  const server = createServer(passOn(to, seen));
  server.on("connect", (request, socket) => {
    seen.push(`tunnel ${request.url}`);
    const next = connect(Number(new URL(to).port), "127.0.0.1", () => {
      socket.write("HTTP/1.1 200 OK\r\n\r\n");
      next.pipe(socket).pipe(next);
    });
    next.on("error", () => socket.destroy());
    socket.on("error", () => next.destroy());
  });
  return { url: `http://127.0.0.1:${await portOf(server)}`, seen };
}

/** Git for Windows brings this program along, and not always on the PATH. */
function openssl(...args: string[]): void {
  const root = execFileSync("git", ["--exec-path"]).toString().trim();
  const beside = ["bin", "../usr/bin"].map((one) =>
    join(dirname(dirname(root)), one),
  );
  const PATH = [process.env["PATH"], ...beside].join(delimiter);
  execFileSync("openssl", args, {
    stdio: "ignore",
    env: { ...process.env, PATH },
  });
}

/** A certificate that only this company knows. */
function ownCertificate(): { readonly key: string; readonly cert: string } {
  const folder = emptyFolder();
  const [key, cert] = [join(folder, "key.pem"), join(folder, "cert.pem")];
  openssl(
    ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2"],
    ...["-keyout", key, "-out", cert, "-subj", "/CN=a company"],
    ...["-addext", "subjectAltName=IP:127.0.0.1"],
  );
  return { key, cert };
}

test("the code comes through the proxy of a company, as everything else does", async () => {
  const desk = await pullRequestDesk("GitHub", [findings()]);
  const proxy = await startProxy(desk.host.url);
  const there = "http://code.example";

  const { code, err } = await start(
    ["review", "--pull-request", desk.host.link.replace(desk.host.url, there)],
    {
      folder: desk.folder,
      environment: {
        ...desk.environment,
        VIZZORI_HOST_URL: there,
        VIZZORI_ALLOW_HTTP: "1",
        NODE_USE_ENV_PROXY: "1",
        HTTP_PROXY: proxy.url,
        NO_PROXY: "127.0.0.1",
      },
    },
  ).ended;

  expect({ code, err }).toMatchObject({ code: 0 });
  expect(proxy.seen.join("\n")).toMatch(/^git\/\S+ http:\/\/code\.example\//m);
  expect(desk.host.fetched()).toContain(READ_TOKEN);
});

test.each(["127.0.0.1", "localhost"])(
  "what is on this computer is never asked by a proxy, which would read the keys: %s",
  async (name) => {
    const desk = await pullRequestDesk("GitHub", [findings()]);
    const proxy = await startProxy(desk.host.url);
    const here = (url = ""): string => url.replace("127.0.0.1", name);

    const { code, err } = await start(
      ["review", "--pull-request", here(desk.host.link)],
      {
        folder: desk.folder,
        environment: {
          ...desk.environment,
          VIZZORI_HOST_URL: here(desk.host.url),
          VIZZORI_MODEL_URL: here(desk.run.url),
          NODE_USE_ENV_PROXY: "1",
          HTTP_PROXY: proxy.url,
          NO_PROXY: "gitlab.example.com",
        },
      },
    ).ended;

    expect(proxy.seen).toEqual([]);
    expect({ code, err }).toMatchObject({ code: 0 });
  },
);

test("the list of who needs no proxy stays, and an option of Node.js counts like its variable", () => {
  const here = "localhost,127.0.0.1,[::1],::1";

  expect(neverByProxyHere({}, [])).toEqual({ no_proxy: here, NO_PROXY: here });
  expect(
    neverByProxyHere({ NO_PROXY: "a.example" }, ["--use-env-proxy"]),
  ).toEqual({
    no_proxy: `a.example,${here}`,
    NO_PROXY: `a.example,${here}`,
    NODE_USE_ENV_PROXY: "1",
  });
  expect(neverByProxyHere({ no_proxy: "*" }, [])).toMatchObject({
    NO_PROXY: "*",
  });
});

test("a certificate of a company opens the code host for git, too", async () => {
  const desk = await pullRequestDesk("GitHub", [findings()]);
  const { key, cert } = ownCertificate();
  const seen: string[] = [];
  const port = await portOf(
    createSafeServer(
      { key: readFileSync(key), cert: readFileSync(cert) },
      passOn(desk.host.url, seen),
    ),
  );
  const there = `https://127.0.0.1:${port}`;
  const review = (more: Readonly<Record<string, string>>) =>
    start(
      [
        "review",
        "--pull-request",
        desk.host.link.replace(desk.host.url, there),
      ],
      {
        folder: desk.folder,
        environment: { ...desk.environment, VIZZORI_HOST_URL: there, ...more },
      },
    ).ended;

  const without = await review({});
  const { code, err } = await review({ NODE_EXTRA_CA_CERTS: cert });

  expect(without.code).toBe(1);
  expect({ code, err }).toMatchObject({ code: 0 });
  expect(seen.join("\n")).toMatch(/^git\//m);
  // Those everybody knows are still there: the host may be a public one.
  const [folder = ""] = readdirSync(join(desk.state, "code"));
  const all = readFileSync(
    join(desk.state, "code", folder, "certificates.pem"),
    "utf8",
  );
  expect(all.match(/BEGIN CERTIFICATE/g)?.length).toBeGreaterThan(50);
});

test("the folder of the code names no proxy, and turns no check of a certificate off", async () => {
  const host = await startHost("GitHub", divides());
  const folder = emptyFolder();
  const url = `${host.url}/${DIALECTS.GitHub.git}`;
  const { signal } = new AbortController();
  const fetchAs = (name: string, from = url) =>
    fetchInto(
      { folder, program: GIT },
      { url: from, key: new Key(READ_TOKEN) },
      [["refs/heads/my-branch", name]],
      signal,
    );
  expect(await fetchAs("refs/first")).toEqual({ ok: true });
  const { key, cert } = ownCertificate();
  const port = await portOf(
    createSafeServer(
      { key: readFileSync(key), cert: readFileSync(cert) },
      passOn(host.url, []),
    ),
  );
  const safe = `https://127.0.0.1:${port}/${DIALECTS.GitHub.git}`;
  for (const [name, value] of [
    [`http.${url}.proxy`, "http://127.0.0.1:9"],
    ["http.proxy", "http://127.0.0.1:9"],
    [`http.${safe}.sslVerify`, "false"],
    ["http.sslVerify", "false"],
  ] as const)
    execFileSync("git", ["-C", folder, "config", name, value]);

  expect(await fetchAs("refs/second")).toEqual({ ok: true });
  expect(await fetchAs("refs/third", safe)).toMatchObject({
    ok: false,
    detail: expect.stringMatching(/certificate/i),
  });
  expect(existsSync(join(folder, "refs", "third"))).toBe(false);
});

test("git goes the way Node.js goes", () => {
  const proxies = {
    HTTPS_PROXY: "http://proxy:1",
    http_proxy: "http://proxy:2",
    HTTP_PROXY: "http://proxy:3",
    NO_PROXY: "*.example.com,localhost",
  };

  expect(readOutside(proxies)).toEqual({
    proxies: { http: undefined, https: undefined },
    noProxy: "",
    ownCertificates: false,
    fetchLimitMs: 30 * 60_000,
  });
  expect(
    readOutside({
      ...proxies,
      NODE_USE_ENV_PROXY: "1",
      NODE_EXTRA_CA_CERTS: "company.pem",
      VIZZORI_FETCH_MINUTES: "240",
    }),
  ).toEqual({
    fetchLimitMs: 240 * 60_000,
    proxies: { http: "http://proxy:2", https: "http://proxy:1" },
    noProxy: ".example.com,localhost",
    ownCertificates: true,
  });
});

test("a wrong limit for a fetch is named before anything is asked", async () => {
  const desk = await pullRequestDesk("GitHub", []);

  const { code, err } = await start(
    ["review", "--pull-request", desk.host.link],
    {
      folder: desk.folder,
      environment: { ...desk.environment, VIZZORI_FETCH_MINUTES: "soon" },
    },
  ).ended;

  expect(code).toBe(1);
  expect(err).toContain("VIZZORI_FETCH_MINUTES must be");
  expect(desk.host.asked()).toEqual([]);
});
