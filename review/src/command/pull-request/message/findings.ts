import type { Part } from "../../../finding/clean/safe.ts";
import {
  NEVER_SILENT,
  type Finding,
  type Selected,
} from "../../../finding/finding.ts";
import { linkTexts } from "../../../publish/links.ts";
import type { Earlier, News } from "../../../publish/memory/shown.ts";
import { showPlaces } from "../../finding-text.ts";
import type { Words } from "./words.ts";

/** So many earlier findings have a box of their own. */
const MOST_IN_FULL = 10;
/** So many lines a list has. There may be hundreds of earlier findings. */
const MOST_IN_LIST = 30;

/** All findings of a message, and under which numbers. */
export function findingParts(news: News, words: Words): readonly Part[] {
  const { fresh, leftOut, earlier, looked } = news;
  const serious = leftOut
    .filter(({ finding }) => NEVER_SILENT.includes(finding.kind))
    .slice(0, MOST_IN_LIST);
  const there = earlier.filter(({ missed }) => !missed);
  const inFull = there.slice(0, MOST_IN_FULL);
  const others = there.slice(MOST_IN_FULL);
  const missed = earlier.filter((one) => one.missed);
  const all = [...fresh, ...serious, ...inFull, ...others, ...missed];
  const places = new Map<{ readonly finding: Selected } | undefined, string>(
    linkTexts(all, words.places).map((text, at) => [all[at], text]),
  );

  const show = (
    one: { readonly finding: Selected },
    number: number,
    more = "",
  ): readonly Part[] => [
    {
      ours: `**${number}. ${called(one.finding, words)}** · ${places.get(one) ?? ""}${more}`,
    },
    { quoted: [wordsOf(one.finding, words)] },
  ];
  const list = (what: string, which: readonly Earlier[], why = ""): Part[] =>
    which.length === 0
      ? []
      : fold(what, [
          {
            ours: [
              ...(why === "" ? [] : [why, ""]),
              ...which
                .slice(0, MOST_IN_LIST)
                .map(
                  (one) =>
                    `- ${called(one.finding, words)} · ${places.get(one) ?? ""} · ${words.since(one.first, one.again)}`,
                ),
              ...(which.length > MOST_IN_LIST
                ? [`- ${words.more(which.length - MOST_IN_LIST)}`]
                : []),
            ].join("\n"),
          },
        ]);

  return [
    ...fresh.flatMap((one, at) => show(one, at + 1)),
    ...(serious.length === 0
      ? []
      : [
          {
            ours: serious
              .map(
                (one) =>
                  `- ${words.alsoConfirmed(called(one.finding, words), places.get(one) ?? "")}`,
              )
              .join("\n"),
          },
        ]),
    ...(inFull.length === 0
      ? []
      : [
          {
            ours: inFull.some(({ again }) => again === undefined)
              ? `${words.shownBefore}. ${looked ? words.ofAnother : words.notLookedAt}`
              : words.shownBefore,
          },
        ]),
    ...inFull.flatMap((one, at) =>
      show(
        one,
        fresh.length + at + 1,
        ` · ${words.since(one.first, one.again)}`,
      ),
    ),
    ...list(words.notInFull(others.length), others),
    ...list(words.missed(missed.length), missed, words.nobodyKnowsWhy),
  ];
}

const called = ({ kind, severity }: Finding, words: Words): string =>
  `${words.kinds[kind]}, ${words.levels[severity]}`;

function wordsOf(
  finding: Selected,
  { failsWith, whatFollows }: Words,
): Extract<Part, { readonly quoted: unknown }>["quoted"][number] {
  const { problem, failure, consequence } = finding;
  return [
    showPlaces(finding),
    problem.untrusted,
    `${failsWith}: ${failure.untrusted}`,
    `${whatFollows}: ${consequence.untrusted}`,
  ].map((untrusted) => ({ untrusted: untrusted.trim() }));
}

/** Parts that a person opens. Both hosts show this, and need the empty lines around what is in it. */
export const fold = (what: string, parts: readonly Part[]): Part[] => [
  { ours: `<details><summary>${what}</summary>` },
  ...parts,
  { ours: "</details>" },
];
