import { spawn } from "node:child_process";
import type { TestProject } from "vitest/node";
import { WINDOWS } from "../windows.ts";
import { PATIENCE_MS } from "../patience.ts";
import { pressCtrlC } from "./ctrl-c.ts";

declare module "vitest" {
  export interface ProvidedContext {
    hearsCtrlC: boolean;
  }
}

/**
 * On Windows a program that was started to ignore Ctrl+C hands that on to all it starts, and Git Bash
 * starts some so. Nothing below can undo it, and nothing says it either. So one program tries, once
 * for all tests.
 */
export default async function setup(project: TestProject): Promise<void> {
  project.provide("hearsCtrlC", !WINDOWS || (await tryIt()));
}

const LISTENS = `
process.on("SIGINT", () => process.exit(7));
setTimeout(() => {}, ${PATIENCE_MS});
process.stdout.write("ready");`;

async function tryIt(): Promise<boolean> {
  const child = spawn(process.execPath, ["-e", LISTENS], {
    windowsHide: true,
    stdio: ["ignore", "pipe", "ignore"],
  });
  const ended = new Promise((resolve) => child.on("close", resolve));
  await new Promise((resolve) => child.stdout.once("data", resolve));
  await pressCtrlC(child);
  return (await ended) === 7;
}
