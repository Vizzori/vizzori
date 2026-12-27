#!/usr/bin/env node
import { homedir } from "node:os";
import { answerTo } from "./command/command.ts";

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  // Once: a person who asks a second time does not want to wait for the record.
  process.once(signal, () => stop.abort());
}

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
});
process.stdout.write(out);
process.stderr.write(err);
process.exitCode = code;
