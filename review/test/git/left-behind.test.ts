import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, request as ask } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test, vi } from "vitest";
import { divides } from "../command/command.ts";
import { READ_TOKEN } from "../host/fake-host.ts";
import { setAge, shelf } from "./shelf.ts";
import { PATIENCE_MS } from "../patience.ts";

const ONE_FETCH = fileURLToPath(new URL("one-fetch.ts", import.meta.url));

/** A way to a code host that keeps the commits back until it is told to let them go. */
async function slowWay(to: string) {
  let letGo = (): void => undefined;
  const mayGo = new Promise<void>((resolve) => (letGo = resolve));
  let waiting = 0;
  let open = 0;
  const server = createServer((request, response) => {
    open += 1;
    response.on("close", () => (open -= 1));
    const { method, headers, url = "" } = request;
    const next = ask(new URL(url, to), { method, headers });
    next.on("response", (answer) => {
      const passOn = (): void => {
        response.writeHead(answer.statusCode ?? 500, answer.headers);
        answer.pipe(response);
      };
      if (method !== "POST") return passOn();
      waiting += 1;
      void mayGo.then(passOn);
    });
    request.pipe(next);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  onTestFinished(() => {
    letGo();
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("port");
  return {
    url: to.replace(/:\d+\//, `:${address.port}/`),
    letGo: () => letGo(),
    waiting: () => waiting,
    open: () => open,
  };
}

test("a git whose review was killed changes nothing any more, however long it runs", async () => {
  const repository = divides();
  const { fetch, folder, url, has } = await shelf(repository);
  const way = await slowWay(url);
  const killed = spawn(
    process.execPath,
    [
      ONE_FETCH,
      folder,
      way.url,
      "refs/heads/my-branch",
      "refs/one",
      READ_TOKEN,
    ],
    { stdio: "ignore", windowsHide: true },
  );
  await vi.waitFor(() => expect(way.waiting()).toBe(1), PATIENCE_MS);
  killed.kill("SIGKILL");
  await new Promise((resolve) => killed.once("close", resolve));
  setAge(`${folder}.lock`, 2 * 60_000);

  const fetching = fetch("refs/one", { from: "refs/heads/main" });
  expect(await fetching).toEqual({ ok: true });
  way.letGo();
  await vi.waitFor(() => expect(way.open()).toBe(0), PATIENCE_MS);
  // It may still write what it got.
  await new Promise((resolve) => setTimeout(resolve, 1_000));

  const name = readFileSync(join(folder, "refs", "one"), "utf8").trim();
  expect(name).toBe(repository.git("rev-parse", "main"));
  expect(await has("refs/one")).toBe(true);
});

test("whoever was taken for dead, and was not, touches neither the code nor the lock", async () => {
  const { fetch, folder, url } = await shelf();
  const lock = `${folder}.lock`;
  const way = await slowWay(url);
  const fetching = fetch("refs/one", { at: way.url });
  await vi.waitFor(() => expect(way.waiting()).toBe(1), PATIENCE_MS);

  writeFileSync(lock, "somebody else");
  setAge(lock, 30_000);
  const signedAt = statSync(lock).mtimeMs;
  // Longer than it takes to give the next sign of life.
  await new Promise((resolve) => setTimeout(resolve, 5_500));
  way.letGo();

  expect(await fetching).toMatchObject({
    ok: false,
    detail: expect.stringContaining("another review took over"),
  });
  expect(existsSync(join(folder, "refs", "one"))).toBe(false);
  expect(readFileSync(lock, "utf8")).toBe("somebody else");
  expect(statSync(lock).mtimeMs).toBe(signedAt);
});
