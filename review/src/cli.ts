#!/usr/bin/env node
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { neverByProxyHere } from "./access/access.ts";
import { answerTo } from "./command/command.ts";
import { aboutPause } from "./command/report.ts";

Object.assign(process.env, neverByProxyHere(process.env, process.execArgv));

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  // Once: a person who asks a second time does not want to wait for the record.
  process.once(signal, () => stop.abort());
}
// Only a process that one of ours started has a channel to it. When that one is killed, nobody waits
// for the review any more, and it would go on costing money. The channel alone keeps nothing alive.
process.once("disconnect", () => stop.abort());
process.on("message", (message) => {
  // The one thing it says to us, in `src/stage/`.
  if (message === "stop") stop.abort();
});
process.channel?.unref();

const {
  code,
  out = "",
  err = "",
} = await answerTo(process.argv.slice(2), {
  folder: process.cwd(),
  environment: process.env,
  home: homedir(),
  cancel: stop.signal,
  tell: (text) => process.stderr.write(text),
  // It is said once, by the process a person started. A program that started us decides itself.
  onPause: (pause) => {
    if (process.connected) process.send?.(pause);
    else process.stderr.write(aboutPause(pause));
  },
  program: fileURLToPath(import.meta.url),
  handOn: (result) => process.send?.(result),
});
process.stdout.write(out);
process.stderr.write(err);
process.exitCode = code;
