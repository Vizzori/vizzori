#!/usr/bin/env node

const USAGE = `usage: vizzori review --base <branch or commit> --head <branch or commit>

Reviews the difference between two commits of the repository in this folder
and prints the bugs it could verify. It writes nothing anywhere else.
`;

/** What the command says, and the exit code it says it with. */
interface Answer {
  readonly code: 0 | 1 | 2;
  readonly out?: string;
  readonly err?: string;
}

function answer(args: readonly string[]): Answer {
  const [command] = args;
  if (command === "--help") return { code: 0, out: USAGE };
  if (command === "review") {
    return {
      code: 1,
      err: "The review did not happen: it is not built yet.\n",
    };
  }
  return { code: 2, err: USAGE };
}

const { code, out = "", err = "" } = answer(process.argv.slice(2));
process.stdout.write(out);
process.stderr.write(err);
process.exitCode = code;
