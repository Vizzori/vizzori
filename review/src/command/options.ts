import { parseArgs } from "node:util";
import { isCommitSha } from "../git/commit.ts";
import { ACCOUNT } from "../host/code-host.ts";
import { LABEL, LANGUAGE } from "../collect/settings/repository/wishes.ts";
import { NAME } from "../reviewer/fields.ts";
import type {
  FromSettings,
  MessageSource,
} from "./pull-request/message-source.ts";

export const USAGE = `usage: vizzori review --base <branch or commit> --head <branch or commit>
       vizzori review --pull-request <link>
       vizzori review publish --pull-request <link> --record <file>
       vizzori review config --explain
       vizzori review replay --set <folder> --budget <dollars>
       vizzori review clean

review: what the head changed since it left the base, in the repository of this
folder. A second agent verifies each bug the first one proposes. The three most
severe of those it confirms are printed, and the rest is counted. What is not
committed is not reviewed. Nothing in the repository changes.

With a link to a pull request of GitHub or a merge request of GitLab, its code
is fetched and reviewed, and the result goes into one message there. The next
review of it writes over the same message, and a new finding of high severity
gets a comment of one line besides. One process reads the code and asks
the model, and another one writes the message. Neither gets the keys of the
other.

A repository can change how it is reviewed in .vizzori/review.yaml. The file is
read from the main branch, or from the base when two branches are compared, and
never from the change itself. It also names the label that skips a review, and
the branches besides the main one whose pull requests are reviewed without a
person who asks. When a value in the file is wrong, the last file that could be
read is used. There is no review when nobody can tell which files it closes, or
when it asks for something that does not work yet.

  --time-limit <seconds>  stop earlier than the reviewer would by itself
  --record <file>         where the record of this run goes. Without it: a new
                          file in ~/.local/state/vizzori/runs
  --reviewer <name>       only this reviewer of the settings. Without it: all that
                          are on, one after the other
  --no-message            review a pull request and write nothing there. It
                          needs no key that writes
  --unasked               no person asked for this review: a program started it.
                          A pull request to a branch that is neither the main one
                          nor named in the settings is then passed over. Without
                          this option it is reviewed, by the settings of the main
                          branch
review publish: the message once more, from the record of a review on this
computer. No model is asked. Before anything is written, each finding is checked
against the code again, and what looks like a key is cut out.

  --record <file>         what the message is about
  --reason <text>         in place of a record: why there was no review. It needs
                          --commit <commit>, and may have --settings <commit>
                          and --began-at <milliseconds since 1970>
  --skipped-by <label>    in place of a record: the label that skipped the
                          review. It needs --commit <commit>, too, and may have
                          the same as a reason and --label-set-by <account>
  --language <language>   of the message: en
  --settings-problem <text>  why older settings were used
  --reviewers <names>     all reviewers in the settings, with commas between them.
                          What only others had found leaves the message
  --reviewers-off <names>  those among them that are off. What only they had
                          found leaves the message, too
  --check                 write nothing, only see whether the comments can be
                          read, and whether the token may write one, as far as
                          the code host says so

review replay: the old pull requests that <folder>/set.yaml lists, to measure
the reviewer. The model then says which findings are bugs the set knows. What
is not certain goes to <folder>/marks.yaml for a person, and the next call reads
what the person wrote there. The records go to <folder>/results. What is there
already is not paid for again.

  --budget <dollars>      nothing begins that could cost more than is left
  --runs <number>         how often each one is reviewed, 1 to 10. Without it: 3
  --reviewer <name>       which reviewer is measured. Without it: the first one

review config --explain: every setting a review would have, and where it came
from. When the file cannot be read, it says why, and shows those that count.

  --base <branch or commit>  whose settings. Without it: the commit checked out

review clean: deletes the records and the fetched code that are older than 90 days.
Nothing else deletes them. Records in a folder you named yourself stay.

  --days <number>         another age, from 1 to 3650

  --help                  print this

The model is reached through two variables:
  VIZZORI_MODEL_URL       its address: the provider, or sluice
  VIZZORI_MODEL_TOKEN     the key or the pass for it

Whoever runs vizzori for others can set the reviewers, the models that may get
the code, and their prices:
  VIZZORI_SERVICE_SETTINGS  a file like service.yaml of this release, by its
                            absolute path, outside the repository under review

A pull request needs three more:
  VIZZORI_HOST_URL          the address of the code host, https://github.com or
                            your own GitHub or GitLab. A link must begin with it
  VIZZORI_HOST_READ_TOKEN   reads the code and the pull request
  VIZZORI_HOST_WRITE_TOKEN  reads and writes comments

Two more help when the write token belongs to an app or to a CI job, and not to
an account made for vizzori:
  VIZZORI_HOST_ACCOUNT_ID   the number of the account that its comments have
  VIZZORI_RECORD_KEY        signs what a message remembers. Without it the write
                            token does, and a new token forgets

Three are for special cases:
  VIZZORI_FETCH_MINUTES     how long the code may take to fetch. Without it: 30
  VIZZORI_PAUSE_PERCENT     for tests: how long vizzori waits before it asks once
                            more, in percent of what it does by itself, from 1 to
                            1000. Without it: 100. Below that it asks sooner than
                            a host or a model expects. A pause that one of them
                            asks for stays as long as it is
  VIZZORI_ALLOW_HTTP        1 allows an address without https that is not on this
                            computer. The key and the code can be read on the way

Exit code: 0 when all of it happened, whatever was found, or when the settings
turn the reviewer off, when a label skips the review, or when it is --unasked and
goes to a branch that nobody named; 1 when it did not happen; 2 when the command
was not understood.
`;

export interface Branches {
  readonly base: string;
  readonly head: string;
}

export interface ReviewOptions {
  readonly timeLimitMs: number | undefined;
  readonly record: string | undefined;
  /** The name of one of the reviewers in the settings. Without it: all that are on. */
  readonly reviewer: string | undefined;
}

export interface PullRequestOptions extends ReviewOptions {
  /** By a person. False when a program started it, for whatever pull request there is. */
  readonly asked: boolean;
}

export interface ReplayOptions {
  /** One of those the service has. */
  readonly reviewer: string | undefined;
  readonly set: string;
  readonly runs: number;
  /** In millionths of a dollar. */
  readonly budget: number;
}

export type Options =
  | {
      readonly kind: "review";
      readonly branches: Branches;
      readonly options: ReviewOptions;
    }
  | {
      readonly kind: "review of a pull request";
      readonly link: string;
      readonly options: PullRequestOptions;
      /** Whether the result goes into the pull request. */
      readonly message: boolean;
    }
  | {
      readonly kind: "publish";
      readonly link: string;
      readonly source: MessageSource;
    }
  /** Whether a message could be written. */
  | { readonly kind: "check"; readonly link: string }
  | { readonly kind: "replay"; readonly options: ReplayOptions }
  | { readonly kind: "clean"; readonly days: number }
  /** Shows the settings of one commit. */
  | { readonly kind: "explain"; readonly base: string }
  | { readonly kind: "help" }
  | { readonly kind: "wrong"; readonly problem: string };

export function readOptions(args: readonly string[]): Options {
  if (args.includes("--help")) return { kind: "help" };
  const [command, second] = args;
  if (command !== "review")
    return wrong("the one command there is today is review");
  try {
    if (second === "replay") return readReplay(args.slice(2));
    if (second === "publish") return readPublish(args.slice(2));
    if (second === "config") return readConfig(args.slice(2));
    if (second === "clean") return readClean(args.slice(2));
    return readReview(args.slice(1));
  } catch (error) {
    // Node.js throws for an option it was not told about, and its message names the option.
    if (error instanceof TypeError) return wrong(error.message);
    throw error;
  }
}

function readReview(args: readonly string[]): Options {
  const { values } = parseArgs({
    args: [...args],
    options: {
      base: { type: "string" },
      head: { type: "string" },
      "pull-request": { type: "string" },
      "no-message": { type: "boolean", default: false },
      unasked: { type: "boolean", default: false },
      record: { type: "string" },
      reviewer: { type: "string" },
      "time-limit": { type: "string" },
    },
  });
  const { base = "", head = "", record, "pull-request": link } = values;
  const { reviewer } = values;
  if (link === "") return wrong("--pull-request needs a link");
  if (link !== undefined && base + head !== "")
    return wrong("--pull-request goes without --base and --head");
  if (link === undefined && (base === "" || head === ""))
    return wrong("--base and --head are both needed");
  if (link === undefined && values["no-message"])
    return wrong("--no-message goes with --pull-request");
  if (link === undefined && values.unasked)
    return wrong("--unasked goes with --pull-request");
  if (record === "") return wrong("--record needs the name of a file");
  const seconds = values["time-limit"];
  if (seconds !== undefined && !/^[1-9]\d{0,5}$/.test(seconds))
    return wrong("--time-limit needs a whole number of seconds");
  const timeLimitMs =
    seconds === undefined ? undefined : Number(seconds) * 1_000;
  const options = { record, reviewer, timeLimitMs };
  return link === undefined
    ? { kind: "review", branches: { base, head }, options }
    : {
        kind: "review of a pull request",
        link,
        options: { ...options, asked: !values.unasked },
        message: !values["no-message"],
      };
}

function readPublish(args: readonly string[]): Options {
  const { values } = parseArgs({
    args: [...args],
    options: {
      "pull-request": { type: "string", default: "" },
      check: { type: "boolean", default: false },
      record: { type: "string" },
      reason: { type: "string" },
      commit: { type: "string", default: "" },
      settings: { type: "string" },
      "began-at": { type: "string" },
      "skipped-by": { type: "string" },
      "label-set-by": { type: "string" },
      language: { type: "string" },
      "settings-problem": { type: "string" },
      reviewers: { type: "string" },
      "reviewers-off": { type: "string" },
    },
  });
  const { "pull-request": link, check, record, reason } = values;
  const { commit, settings, "began-at": began } = values;
  const { language, "skipped-by": label, "label-set-by": account } = values;
  if (link === "") return wrong("--pull-request needs a link");
  const given = [check || undefined, record, reason, label].filter(
    (one) => one !== undefined,
  );
  if (given.length !== 1)
    return wrong(
      "one of --record, --reason, --skipped-by and --check is needed",
    );
  if (check) return { kind: "check", link };
  if (language !== undefined && !LANGUAGE.holds(language))
    return wrong(`--language must be ${LANGUAGE.called}`);
  const mistake = values["settings-problem"];
  const reviewers = values.reviewers?.split(",");
  const off = values["reviewers-off"]?.split(",");
  if (![...(reviewers ?? []), ...(off ?? [])].every((name) => NAME.holds(name)))
    return wrong(
      "--reviewers and --reviewers-off need names with commas between them",
    );
  if (off?.every((name) => reviewers?.includes(name)) === false)
    return wrong("--reviewers-off needs names that --reviewers has as well");
  const from: FromSettings = { language, mistake, reviewers, off };
  const publish = (source: MessageSource): Options => ({
    kind: "publish",
    link,
    source,
  });
  if (record === "") return wrong("--record needs the name of a file");
  if (record !== undefined)
    return publish({ ...from, kind: "record", file: record });
  if (reason === "") return wrong("--reason needs a text");
  if (
    !isCommitSha(commit) ||
    (settings !== undefined && !isCommitSha(settings))
  )
    return wrong(
      "--reason and --skipped-by need the full names of their commits",
    );
  if (began !== undefined && !/^[1-9]\d{0,14}$/.test(began))
    return wrong("--began-at needs a time in milliseconds");
  const beganAt = began === undefined ? undefined : Number(began);
  if (reason !== undefined)
    return publish({
      ...from,
      kind: "reason",
      commit,
      settings,
      reason,
      beganAt,
    });
  if (account !== undefined && !ACCOUNT.holds(account))
    return wrong(`--label-set-by needs ${ACCOUNT.called}`);
  return LABEL.holds(label)
    ? publish({
        ...from,
        kind: "skipped",
        commit,
        settings,
        label,
        account,
        beganAt,
      })
    : wrong(`--skipped-by needs ${LABEL.called}`);
}

function readReplay(args: readonly string[]): Options {
  const { values } = parseArgs({
    args: [...args],
    options: {
      set: { type: "string" },
      budget: { type: "string" },
      runs: { type: "string", default: "3" },
      reviewer: { type: "string" },
    },
  });
  const { set = "", budget = "", runs, reviewer } = values;
  if (set === "") return wrong("--set needs the folder of a set");
  // No default: thirty runs may cost ninety dollars, and that is for a person to say.
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(budget))
    return wrong("--budget needs a number of dollars, such as 30");
  if (!/^([1-9]|10)$/.test(runs))
    return wrong("--runs needs a whole number from 1 to 10");
  return {
    kind: "replay",
    options: {
      set,
      reviewer,
      runs: Number(runs),
      budget: Math.round(Number(budget) * 1_000_000),
    },
  };
}

function readConfig(args: readonly string[]): Options {
  const { values } = parseArgs({
    args: [...args],
    options: {
      explain: { type: "boolean", default: false },
      base: { type: "string", default: "HEAD" },
    },
  });
  if (!values.explain) return wrong("config needs --explain");
  return values.base === ""
    ? wrong("--base needs a branch or a commit")
    : { kind: "explain", base: values.base };
}

function readClean(args: readonly string[]): Options {
  const { values } = parseArgs({
    args: [...args],
    options: { days: { type: "string", default: "90" } },
  });
  const days = Number(values.days);
  // Not 0: a review that has just ended would lose its record.
  return /^[1-9]\d{0,3}$/.test(values.days) && days <= 3650
    ? { kind: "clean", days }
    : wrong("--days needs a whole number from 1 to 3650");
}

function wrong(problem: string): Options {
  return { kind: "wrong", problem };
}
