import { createHash } from "node:crypto";
import { existsSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { alone } from "../../src/git/kept/lock.ts";
import { emptyFolder } from "../command/command.ts";

const { signal } = new AbortController();

/** Nobody has said for so long that it still works here. */
function forsake(lock: string, owner: string): void {
  writeFileSync(lock, owner);
  const then = new Date(Date.now() - 2 * 60_000);
  utimesSync(lock, then, then);
}

test("of many that find the same dead one, one at a time goes on", async () => {
  const folder = join(emptyFolder(), "shop");
  let inside = 0;
  let most = 0;
  for (let round = 0; round < 12; round += 1) {
    forsake(`${folder}.lock`, `dead ${round}`);

    const all = await Promise.all(
      Array.from({ length: 6 }, () =>
        alone(folder, 20_000, signal, async () => {
          most = Math.max(most, ++inside);
          await new Promise((resolve) => setTimeout(resolve, 5));
          inside -= 1;
        }),
      ),
    );

    expect(all.every(({ held }) => held)).toBe(true);
  }
  expect(most).toBe(1);
});

test("a process that died while it removed the lock of a dead one holds nobody up either", async () => {
  const folder = join(emptyFolder(), "shop");
  const lock = `${folder}.lock`;
  const name = createHash("sha256").update("dead").digest("hex");
  const right = `${lock}.${name.slice(0, 16)}`;
  for (const file of [lock, right]) forsake(file, "dead");

  expect(await alone(folder, 5_000, signal, async () => "done")).toEqual({
    held: true,
    value: "done",
  });
  expect(existsSync(lock)).toBe(false);
  expect(existsSync(right)).toBe(false);
});
