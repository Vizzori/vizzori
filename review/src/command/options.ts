import { parseArgs } from "node:util";

export const USAGE = `usage: vizzori review --base <branch or commit> --head <branch or commit>

Reviews what the head changed since it left the base, in the repository of this
folder, and prints the bugs a model proposes. Nobody verifies them yet. What is
not committed is not reviewed. Nothing in the repository changes.

  --time-limit <seconds>  stop earlier than the reviewer would by itself
  --record <file>         where the record of this run goes. Without it: a new
                          file in ~/.local/state/vizzori/runs
  --help                  print this

The model is reached through two variables:
  VIZZORI_MODEL_URL       its address: the provider, or sluice
  VIZZORI_MODEL_TOKEN     the key or the pass for it

Exit code: 0 when the review happened, whatever it found; 1 when it did not;
2 when the command was not understood.
`;

export interface ReviewOptions {
  readonly base: string;
  readonly head: string;
  readonly timeLimitMs: number | undefined;
  readonly record: string | undefined;
}

export type Options =
  | { readonly kind: "review"; readonly options: ReviewOptions }
  | { readonly kind: "help" }
  | { readonly kind: "wrong"; readonly problem: string };

export function readOptions(args: readonly string[]): Options {
  const parsed = parse(args);
  if (typeof parsed === "string") return wrong(parsed);
  const { values, positionals } = parsed;
  if (values.help) return { kind: "help" };
  if (positionals.join(" ") !== "review")
    return wrong("the one command there is today is review");
  const { base = "", head = "", record } = values;
  if (base === "" || head === "")
    return wrong("--base and --head are both needed");
  if (record === "") return wrong("--record needs the name of a file");
  const seconds = values["time-limit"];
  if (seconds !== undefined && !/^[1-9]\d{0,5}$/.test(seconds))
    return wrong("--time-limit needs a whole number of seconds");
  const timeLimitMs =
    seconds === undefined ? undefined : Number(seconds) * 1_000;
  return { kind: "review", options: { base, head, record, timeLimitMs } };
}

/** The options as they stand, or what is wrong with them. */
function parse(args: readonly string[]) {
  try {
    return parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        base: { type: "string" },
        head: { type: "string" },
        record: { type: "string" },
        "time-limit": { type: "string" },
        help: { type: "boolean" },
      },
    });
  } catch (error) {
    // Node.js throws for an option it was not told about, and its message names the option.
    if (error instanceof TypeError) return error.message;
    throw error;
  }
}

function wrong(problem: string): Options {
  return { kind: "wrong", problem };
}
