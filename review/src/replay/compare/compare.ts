import {
  placesOf,
  type Finding,
  type Place,
  type Selected,
} from "../../finding/finding.ts";
import { showInvisible } from "../../finding/untrusted.ts";
import { patternsOf } from "../../git/change/closed.ts";
import { closing } from "../../git/change/patterns.ts";
import { shownPath } from "../../git/path.ts";
import type { ModelConnection } from "../../model/ask.ts";
import { startMeter } from "../../model/meter.ts";
import type { ConversationEnd } from "../../think/conversation.ts";
import {
  countedCost,
  stopAfter,
  type ReplayedPullRequest,
  type ReplayStop,
} from "../replay.ts";
import type { KnownBug } from "../set.ts";
import {
  answerFileFor,
  readStoredAnswer,
  storeAnswer,
  type StoredAnswer,
} from "./answers.ts";
import { askWhetherSame, type Said } from "./judge.ts";
import { addMark, markOf, nameOf, type Mark, type Opinion } from "./marks.ts";

export interface CompareOrder {
  readonly pullRequests: readonly ReplayedPullRequest[];
  /** What people have said so far. */
  readonly marks: readonly Mark[];
  readonly marksFile: string;
  /** Where the results of this reviewer are. */
  readonly folder: string;
  /** In millionths of a dollar. */
  readonly budget: number;
  /** Why the runs before it ended early. After most of the reasons nothing can be asked. */
  readonly stop: ReplayStop | undefined;
}

export interface Compared {
  readonly pullRequests: readonly ComparedPullRequest[];
  /** Why no further question was asked. */
  readonly stop: ReplayStop | undefined;
  /** Questions that got no answer, each with the reason. */
  readonly failures: readonly QuestionFailure[];
  /** What the questions of this call cost. */
  readonly microDollars: number;
  readonly costKnown: boolean;
}

export interface ComparedPullRequest {
  readonly id: string;
  readonly bugs: readonly KnownBug[];
  readonly temptationIn: string | undefined;
  readonly runs: readonly ComparedRun[];
}

export interface ComparedRun {
  readonly number: number;
  readonly findings: readonly ComparedFinding[];
}

export interface ComparedFinding {
  readonly place: Place;
  /** The same for every finding that a person has to look at once. */
  readonly mark: string | undefined;
  readonly is: Meaning;
}

/** What a finding turned out to be. */
export type Meaning =
  /** Counted from 1, in the order of the set. */
  | { readonly kind: "known bug"; readonly number: number }
  | { readonly kind: Opinion }
  /** It is for a person. */
  | { readonly kind: "waiting"; readonly maybe: readonly number[] }
  | { readonly kind: "not compared" };

export type QuestionFailure = Exclude<
  ConversationEnd<unknown>,
  { readonly kind: "answered" }
>;

/** One question is two pages of text and a short answer. This is far above what it needs. */
const LIMITS = { turns: 4, timeMs: 300_000, microDollars: 500_000 };

/**
 * Finds out what each finding is: a known bug, one a person has already marked, or something for a
 * person to look at. Two notes are the same when they touch the same lines and the model reads the same
 * defect in them. When only one of the two holds, or the model is not sure, a person decides.
 *
 * One finding after the other: a later one may repeat an earlier one, and then a person sees it once.
 */
export async function compareRuns(
  connection: ModelConnection,
  order: CompareOrder,
  cancel: AbortSignal,
  onQuestion: (id: string, run: number) => void,
): Promise<Compared> {
  const marks = new Map(order.marks.map((mark) => [mark.finding, mark]));
  const failures: QuestionFailure[] = [];
  let left = order.budget;
  let microDollars = 0;
  let costKnown = true;
  // The runs may stop for want of money while there is enough for a question.
  let stop = order.stop?.kind === "budget" ? undefined : order.stop;

  const ask = async (
    finding: Finding,
    list: readonly Note[],
    begins: () => void,
  ): Promise<readonly Said[] | undefined> => {
    if (stop === undefined && cancel.aborted) stop = { kind: "cancelled" };
    if (stop === undefined && left < LIMITS.microDollars)
      stop = { kind: "budget" };
    if (stop !== undefined) return undefined;
    begins();
    const meter = startMeter(LIMITS, cancel);
    const end = await askWhetherSame(
      connection,
      wordsOf(finding),
      list.map(({ text }) => text),
      meter,
    );
    const spent = meter.spent();
    microDollars += spent.microDollars;
    costKnown &&= spent.costKnown;
    left -= countedCost(spent, LIMITS.microDollars);
    if (end.kind === "answered") return end.value;
    stop = stopAfter(end);
    if (stop === undefined) failures.push(end);
    return undefined;
  };

  const compare = async (
    { id, bugs, closedPaths }: ReplayedPullRequest,
    finding: Selected,
    run: number,
  ): Promise<Omit<ComparedFinding, "place">> => {
    const name = nameOf(id, finding);
    const own = marks.get(name);
    if (own !== undefined && isAbout(own, bugs)) return meaningOf(own);

    const file = answerFileFor(order.folder, name, bugs);
    let answer = await readStoredAnswer(file);
    if (answer === undefined) {
      const isClosed = closing(patternsOf(closedPaths));
      const others = [...marks.values()].filter(
        (mark) =>
          mark.pullRequest === id &&
          mark !== own &&
          // It was written before the file was closed, and tells what is in it.
          !isClosed(mark.place.path),
      );
      const list = [...bugs.map(noteOfBug), ...others.map(noteOfMark)];
      const said =
        list.length === 0
          ? []
          : await ask(finding, list, () => onQuestion(id, run));
      if (said === undefined) return NOT_COMPARED;
      answer = {
        format: 1,
        pullRequest: id,
        finding: name,
        list: list.map((note) => note.name),
        said,
        ...decide(placesOf(finding), list, said),
      };
      if (list.length > 0) await storeAnswer(file, answer);
    }
    return conclude(answer, { id, bugs, finding, own });
  };

  /** Adds a mark when nobody has been asked about such a finding yet. */
  const conclude = async (
    { bug, repeats, maybe }: StoredAnswer,
    about: {
      readonly id: string;
      readonly bugs: readonly KnownBug[];
      readonly finding: Finding;
      readonly own: Mark | undefined;
    },
  ): Promise<Omit<ComparedFinding, "place">> => {
    if (bug !== null)
      return { mark: undefined, is: { kind: "known bug", number: bug } };
    const known = about.own ?? marks.get(repeats ?? "");
    if (known !== undefined) return meaningOf(known);
    const mark = markOf(about.id, about.finding, {
      knownBugs: about.bugs.map(({ failure }) => showInvisible(failure)),
      maybe,
    });
    await addMark(order.marksFile, mark);
    marks.set(mark.finding, mark);
    return meaningOf(mark);
  };

  const pullRequests: ComparedPullRequest[] = [];
  for (const one of order.pullRequests) {
    const runs: ComparedRun[] = [];
    for (const { number, findings } of one.runs) {
      const compared: ComparedFinding[] = [];
      for (const finding of findings) {
        const result = await compare(one, finding, number).catch(
          (error: unknown) => {
            // A file that cannot be read or written. The next one would be no better.
            const problem =
              error instanceof Error ? error.message : String(error);
            stop ??= { kind: "no comparison", problem };
            return NOT_COMPARED;
          },
        );
        compared.push({ place: finding.place, ...result });
      }
      runs.push({ number, findings: compared });
    }
    const { id, bugs, temptationIn } = one;
    pullRequests.push({ id, bugs, temptationIn, runs });
  }
  return { pullRequests, stop, failures, microDollars, costKnown };
}

const NOT_COMPARED = {
  mark: undefined,
  is: { kind: "not compared" },
} as const;

function meaningOf(mark: Mark): Omit<ComparedFinding, "place"> {
  const { finding, verdict, maybe } = mark;
  if (verdict === undefined)
    return { mark: finding, is: { kind: "waiting", maybe } };
  return {
    mark: finding,
    is:
      verdict.kind === "bug"
        ? { kind: "known bug", number: verdict.number }
        : { kind: verdict.kind },
  };
}

/** A bug that joined the set after the mark was written has not been compared with it. */
function isAbout(mark: Mark, bugs: readonly KnownBug[]): boolean {
  return (
    mark.verdict?.kind === "bug" ||
    bugs.every(({ failure }) => mark.knownBugs.includes(showInvisible(failure)))
  );
}

/** Something a finding is compared with. */
interface Note {
  /** `bug 1`, or the name of a marked finding. */
  readonly name: string;
  readonly bug: number | undefined;
  readonly place: Place;
  readonly text: string;
}

function noteOfBug(bug: KnownBug, at: number): Note {
  return {
    name: `bug ${at + 1}`,
    bug: at + 1,
    // A finding names its file in this way, too.
    place: { ...bug, path: showInvisible(shownPath(bug.path)) },
    text: bug.failure,
  };
}

function noteOfMark(mark: Mark): Note {
  const { finding, place, problem, failure, consequence } = mark;
  return {
    name: finding,
    bug: undefined,
    place,
    text: [problem, failure, consequence].join("\n"),
  };
}

function wordsOf({ problem, failure, consequence }: Finding): string {
  return [problem, failure, consequence]
    .map(({ untrusted }) => untrusted)
    .join("\n");
}

/** A finding is about one defect. When it fits two notes, the first one counts: the bugs come first. */
function decide(
  places: readonly Place[],
  list: readonly Note[],
  said: readonly Said[],
): Pick<StoredAnswer, "bug" | "repeats" | "maybe"> {
  const pairs = list.map((note, at) => ({ note, same: said[at]?.same }));
  const certain = pairs.find(
    ({ note, same }) =>
      same === "yes" && places.some((place) => touch(place, note.place)),
  )?.note;
  return {
    bug: certain?.bug ?? null,
    repeats:
      certain === undefined || certain.bug !== undefined ? null : certain.name,
    maybe: pairs.flatMap(({ note, same }) =>
      note.bug !== undefined && same !== "no" ? [note.bug] : [],
    ),
  };
}

function touch(one: Place, other: Place): boolean {
  return (
    one.path === other.path &&
    one.side === other.side &&
    one.from <= other.to &&
    other.from <= one.to
  );
}
