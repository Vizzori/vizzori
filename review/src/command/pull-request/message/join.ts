import type { CommitSha } from "../../../git/commit.ts";
import type { WriteAccess } from "../../../host/address.ts";
import type { Found, Message } from "../../../publish/message.ts";
import {
  readRecordLine,
  signerFor,
  writeRecordLine,
} from "../../../publish/memory/record-line.ts";
import { saidByThoseThere, withoutGone } from "../../../publish/memory/gone.ts";
import {
  askedFor,
  compareWithShown,
  lookedAt,
  NOTHING_SHOWN,
  whenSeen,
  type Result,
  type Shown,
  type WhereNow,
} from "../../../publish/memory/shown.ts";
import { nameFor } from "../../../publish/news.ts";
import { bodyOf, type Telling } from "./body.ts";
import type { Words } from "./words.ts";

/** What came out, before anybody looked at what the message says already. */
export interface Outcome extends Pick<Telling, "settings" | "about"> {
  readonly result: Result;
  /** So many findings did not pass the last check. */
  readonly withheld: number;
  /** Asks git what became of the files of earlier commits. */
  readonly renamedSince: (earlier: ReadonlySet<CommitSha>) => Promise<WhereNow>;
}

export interface ToSay extends Outcome, Pick<Telling, "ownCheck" | "mistake"> {
  /** The names of all reviewers in the settings. Nothing when nobody has read these. */
  readonly reviewers: readonly string[] | undefined;
  /** The names of those among them that are off. */
  readonly off: readonly string[] | undefined;
}

export interface Next {
  readonly message: Message;
  /** For whoever runs vizzori. The message has them as well. */
  readonly notices: readonly string[];
  readonly toTell: ToTell | undefined;
}

/** What gets a comment of its own. */
interface ToTell {
  readonly name: string;
  /** The link leads to the message. */
  readonly line: (link: string) => string;
}

/** What the message says next, on top of what it says now. Nothing when it must stay as it is. */
export async function join(
  { result, withheld, renamedSince, reviewers, off, ...telling }: ToSay,
  seen: Found | undefined,
  { place, key, signs }: Pick<WriteAccess, "place" | "key" | "signs">,
  words: Words,
): Promise<Next | undefined> {
  const sign = signerFor(signs, place);
  const known =
    seen === undefined
      ? NOTHING_SHOWN
      : // The key of the host signed before there was one for it.
        [sign, signerFor(key, place)]
          .map((one) => readRecordLine(seen.record, one))
          .find((read) => read !== undefined);
  const isLost = known === undefined || known === "of another version";
  const memory = isLost ? NOTHING_SHOWN : whenSeen(known, seen?.news ?? []);
  const looked = lookedAt(memory, result);
  if (looked === undefined) return undefined;
  const whereNow = await renamedSince(askedFor(memory.shown, result));
  const compare = (shown: readonly Shown[]) =>
    compareWithShown(shown, result, whereNow);
  const areOff = new Set(off);
  const there =
    reviewers && new Set(reviewers.filter((name) => !areOff.has(name)));
  const {
    news,
    shown: all,
    gone,
  } = there === undefined
    ? { ...compare(memory.shown), gone: undefined }
    : withoutGone(
        compare(saidByThoseThere(memory.shown, there)),
        there,
        areOff,
      );
  // The first message is a mail by itself. And when nobody knows what people have seen, nobody can say
  // what is new to them.
  const isTold = seen === undefined || isLost;
  const shown = isTold ? all.map((one) => ({ ...one, told: true })) : all;
  const isDone = result.happened && !isTold && memory.result !== "told";
  const toTell = whatToTell(shown, isDone, result, words);
  const { line: record, forgotten } = writeRecordLine(
    {
      ...looked,
      result: !result.happened ? "none" : isDone ? "untold" : "told",
      comment: toTell?.name ?? "",
      shown,
    },
    sign,
  );
  const notices = [
    ...(known === undefined ? [words.notRemembered] : []),
    ...(known === "of another version" ? [words.otherVersion] : []),
    ...(forgotten === 0 ? [] : [words.forgotten(forgotten)]),
    ...(gone === undefined || gone.findings === 0 ? [] : [words.gone(gone)]),
    ...(withheld === 0 ? [] : [words.withheld(withheld)]),
  ];
  const { reviewer, commit } = result;
  const parts = bodyOf({ ...telling, reviewer, commit, news, notices }, words);
  return { message: { parts, record }, notices, toTell };
}

/**
 * What is worth a mail to everybody: a serious finding nobody heard of, whichever review brought it,
 * and a result that people wait for.
 */
function whatToTell(
  shown: readonly Shown[],
  isDone: boolean,
  { commit, beganAt }: Result,
  words: Words,
): ToTell | undefined {
  const serious = shown.filter(({ told, missed }) => !told && !missed);
  if (serious.length === 0 && !isDone) return undefined;
  const which = serious.map(({ identity }) => identity);
  return {
    name: nameFor([commit, beganAt, ...which].join(" ")),
    line: (link) =>
      serious.length === 0
        ? words.isDone(link)
        : words.newAndSerious(serious.length, link),
  };
}
