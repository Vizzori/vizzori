import { showInvisible } from "../../finding/untrusted.ts";
import { listChanged, type ListedFile } from "../../git/change/change.ts";
import type { CommitSha } from "../../git/commit.ts";
import { GitFailure } from "../../git/process.ts";
import { openFetched, type CodePlace } from "../fetched.ts";
import { partOfCheck, PARTS_OF_CHECK } from "./parts.ts";

/** Whether a pull request changes what would have caught a mistake in it. */
export interface OwnCheck {
  readonly changed: boolean;
  /** For the message. It holds names a stranger chose. Nothing when there is nothing to say. */
  readonly words: string | undefined;
}

/**
 * Looks at every file of the change, also at those the reviewer leaves out. It asks git and not the
 * record: the record was written by the process that read the text of a stranger.
 *
 * That git does not work may be why there was no review. The message says so all the same, so this
 * fails with an answer.
 */
export async function readOwnCheck(
  commit: CommitSha,
  place: CodePlace,
  signal: AbortSignal,
): Promise<OwnCheck> {
  try {
    return await lookAtFiles(commit, place, signal);
  } catch (error) {
    if (signal.aborted || !(error instanceof GitFailure)) throw error;
    return notKnown("git cannot read the change.");
  }
}

async function lookAtFiles(
  commit: CommitSha,
  place: CodePlace,
  signal: AbortSignal,
): Promise<OwnCheck> {
  const opened = await openFetched(commit, place, signal);
  if (!opened.ok) return notKnown(opened.problem);
  const { snapshot, base } = opened.fetched;
  const listed = await listChanged(snapshot, base, signal);
  if (!listed.ok)
    return notKnown(
      listed.reason === "too large"
        ? "the list of its files is too long."
        : "it has no commit in common with the main branch.",
    );
  const lines = PARTS_OF_CHECK.flatMap((part) => {
    const names = listed.files
      .filter((file) => touches(file) === part)
      .map(showFile);
    return names.length === 0 ? [] : [`   ${part}: ${asManyAsFit(names)}`];
  });
  return lines.length === 0
    ? { changed: false, words: undefined }
    : {
        changed: true,
        words: [
          "It changed the check, so look at these files yourself:",
          ...lines,
        ].join("\n"),
      };
}

/** Silence would read as "it changed none". */
function notKnown(why: string): OwnCheck {
  return {
    changed: false,
    words: `Whether it changed the check is not known: ${why}`,
  };
}

/** A new test takes nothing away from the others. A new file of any other part can. */
function touches({ path, status, before }: ListedFile) {
  const was = before === undefined ? undefined : partOfCheck(before);
  if (was !== undefined) return was;
  const part = partOfCheck(path);
  const isNew = status === "added" || status === "moved";
  return part === "tests" && isNew ? undefined : part;
}

function showFile({ path, status, before }: ListedFile): string {
  const name = showName(path);
  if (before !== undefined) return `${name} (was ${showName(before)})`;
  return status === "deleted" ? `${name} (deleted)` : name;
}

const MAX_NAME = 300;

/** A name can hold a line break, and would then write a line of its own into the message. */
function showName(path: string): string {
  const name = showInvisible(
    /[\n\r\t]/.test(path) ? JSON.stringify(path) : path,
  );
  if (name.length <= MAX_NAME) return name;
  const half = MAX_NAME / 2;
  return `${name.slice(0, half)}…${name.slice(-half)}`;
}

/** Of one part. Many of them must not push the findings out of the message. */
const MAX_NAMES = 500;

function asManyAsFit(names: readonly string[]): string {
  let length = 0;
  const shown = names.filter((name, at) => {
    length += name.length;
    return at === 0 || length <= MAX_NAMES;
  });
  const more = names.length - shown.length;
  return `${shown.join(", ")}${more === 0 ? "" : `, and ${more} more`}`;
}
