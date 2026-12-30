import { countedIn } from "../engine/money.ts";
import { costOf, endOf, heldIn, termsOf, tryIn } from "../engine/reading.ts";
import {
  branchOf,
  nameOf,
  type Entry,
  type Limit,
  type NotStarted,
  type Outcome,
  type Run,
} from "../journal.ts";

type Planned = Extract<Entry, { kind: "planned" }>;

interface Node {
  /** The first line says what it is, the others what is to be known about it. */
  readonly lines: readonly string[];
  readonly name: string | undefined;
  readonly from: readonly string[];
}

/**
 * The journal, drawn as a tree. A run that grew out of several stands under the last of them and
 * names them all. `names` says who the people are; the journal does not.
 */
export function drawGraph(
  journal: readonly Entry[],
  names: ReadonlyMap<string, string> = new Map(),
): string {
  const nodes = journal.flatMap((entry): Node[] => {
    if (entry.kind === "planned") return [nodeOf(entry, journal)];
    return entry.kind === "not started" ? [nodeOfNone(entry)] : [];
  });
  const roots = nodes.filter(({ from }) => from.length === 0);
  return [
    headline(journal, names),
    ...roots.flatMap((root) => draw(root, nodes, { first: "", rest: "" })),
    "",
  ].join("\n");
}

function draw(
  { name, lines, from }: Node,
  nodes: readonly Node[],
  indent: { readonly first: string; readonly rest: string },
): readonly string[] {
  const [first = "", ...more] = lines;
  const grown = nodes.filter(
    (node) => name !== undefined && node.from.at(-1) === name,
  );
  const origin = from.length > 1 ? `, from ${from.join(", ")}` : "";
  const side = grown.length > 0 ? "|  " : "   ";
  return [
    `${indent.first}${first}${origin}`,
    ...more.map((line) => `${indent.rest}${side}${line}`),
    ...grown.flatMap((node, at) =>
      draw(node, nodes, {
        first: `${indent.rest}+- `,
        rest: `${indent.rest}${at === grown.length - 1 ? "   " : "|  "}`,
      }),
    ),
  ];
}

function headline(
  journal: readonly Entry[],
  names: ReadonlyMap<string, string>,
): string {
  const { task, flow, microDollars, pausesMs } = termsOf(journal);
  const { number, waits } = tryIn(journal);
  const of = pausesMs.length + 1;
  let end = waits ? `waits for try ${waits.next} of ${of}` : "under way";
  let by = "";
  for (const entry of journal) {
    if (entry.kind === "stopped") {
      const { stopped } = entry;
      by = ` by ${stopped.by === "a person" ? (names.get(stopped.person) ?? stopped.by) : stopped.by}`;
    }
    if (entry.kind === "closed") ({ end } = entry);
  }
  const tries = number > 1 ? `, try ${number} of ${of}` : "";
  const held = countedIn(journal) - countedIn(journal, undefined, "hoped");
  const waiting =
    heldIn(journal).length > 0 ? `, ${dollars(held)} of it held` : "";
  return `${task}, ${flow.name} ${flow.version}: ${end}${by}${tries}, ${dollars(countedIn(journal))} of ${dollars(microDollars)}${waiting}`;
}

function nodeOf(
  { run, from, because, limit }: Planned,
  journal: readonly Entry[],
): Node {
  const name = nameOf(run);
  const outcome = endOf(run, journal);
  const why = because === "flow" ? "" : ` because of ${because}`;
  const lines = [
    `${name}${why}: ${endingOf(outcome)}${priceOf(run, limit, journal)}`,
    ...detailsOf(outcome, name),
  ];
  for (const entry of journal) {
    if (entry.kind === "reacted" && nameOf(entry.run) === name) {
      const { when, about, rule, place } = entry;
      const what = about === undefined ? when : `${when} (${about})`;
      lines.push(`${what} -> ${entry.do}, place ${place + 1}, by ${rule}`);
    }
    if (entry.kind === "too late" && nameOf(entry.run) === name)
      lines.push("its result came too late and was refused");
  }
  return { name, from, lines };
}

const nodeOfNone = ({ step, item, from, why, money }: NotStarted): Node => ({
  name: undefined,
  from,
  lines: [
    `${branchOf({ step, item })}: not started, ${why}`,
    ...(money === undefined
      ? []
      : [
          `it may cost ${dollars(money.needs)}, and there is at most ${dollars(money.most)} for it`,
        ]),
  ],
});

function endingOf(outcome: Outcome | undefined): string {
  if (outcome === undefined) return "under way";
  switch (outcome.status) {
    case "ok":
      return outcome.verdict ?? "ok";
    case "partial":
    case "failed": {
      const { status, cause, about } = outcome;
      const verdict =
        outcome.status === "partial" && outcome.verdict !== undefined
          ? `${outcome.verdict}, `
          : "";
      return `${verdict}${status}, ${cause}${about === undefined ? "" : ` (${about})`}`;
    }
    case "cancelled":
      return outcome.stop === "not confirmed"
        ? "nobody knows whether it still works"
        : "stopped";
    case "lost":
      return "nobody knows how it ended";
  }
}

/** A program costs nothing, and says nothing about it. */
function priceOf(run: Run, limit: Limit, journal: readonly Entry[]): string {
  if (limit.microDollars === 0) return "";
  const most = dollars(limit.microDollars);
  if (endOf(run, journal) === undefined) return `, at most ${most}`;
  const cost = costOf(run, journal);
  if (cost !== undefined) return `, ${dollars(cost)} of ${most}`;
  return heldIn(journal).some((one) => nameOf(one) === nameOf(run))
    ? `, price not known yet, ${most} held`
    : `, price unknown, ${most} counted`;
}

function detailsOf(
  outcome: Outcome | undefined,
  name: string,
): readonly string[] {
  if (outcome?.status !== "ok" && outcome?.status !== "partial") return [];
  const { handed = [], left = [], numbers = {} } = outcome;
  const counts = Object.entries(numbers);
  return [
    ...(counts.length === 0
      ? []
      : [counts.map(([what, count]) => `${what} ${count}`).join(", ")]),
    ...handed.map(({ item, from }) =>
      from.every((one) => one === name)
        ? `hands on ${item}`
        : `hands on ${item}, from ${from.join(", ")}`,
    ),
    ...left.map(({ item, why }) => `leaves out ${item}: ${why}`),
  ];
}

const dollars = (microDollars: number): string =>
  `$${(microDollars / 1_000_000).toFixed(2)}`;
