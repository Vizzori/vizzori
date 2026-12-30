import { SETTINGS_FILE } from "../../collect/settings/file.ts";
import { lastGoodSettings } from "../../collect/settings/repository/last-good.ts";
import {
  NO_WISHES,
  type Wishes,
} from "../../collect/settings/repository/wishes.ts";
import { showInvisible } from "../../finding/untrusted.ts";
import { findCommit, findRepository } from "../../git/snapshot.ts";
import type { Reviewer, Source } from "../../reviewer/reviewer.ts";
import { gitOf, type Answer, type Surroundings } from "../answer.ts";
import { olderSettings, orWhyNot, placeOf, releaseFor } from "./conduct.ts";

/** `vizzori review config --explain`: how a change to this commit would be reviewed, and why so. */
export function explainSettings(
  base: string,
  surroundings: Surroundings,
): Promise<Answer> {
  const { folder, cancel } = surroundings;
  return orWhyNot(async () => {
    const read = await releaseFor(surroundings);
    if (!read.ok) return read.answer;
    const program = gitOf(surroundings);
    const repository = await findRepository({ folder, program }, cancel);
    if (repository === undefined)
      return cannot(`${folder} is not in a git repository.`);
    const commit = await findCommit(repository, base, cancel);
    if (commit === undefined)
      return cannot(`there is no branch or commit ${base} in this repository.`);
    const from = { ...repository, commit };
    const settings = await lastGoodSettings(from, read.release, cancel);
    if (!settings.ok) return cannot(settings.problem);
    const { reviewers, wishes, mistake } = settings;
    const file = reviewers[0]?.sources.file;
    const older = file === undefined ? "the release" : placeOf(file);
    const head =
      mistake !== undefined
        ? `${olderSettings(mistake)}These are those of ${older}.\n\n`
        : file === undefined
          ? `There is no ${SETTINGS_FILE} at ${commit}.\n\n`
          : "";
    const tables = reviewers.map((one) => table(rowsOf(one)));
    tables.push(table(rowsOfWishes(wishes)));
    return { code: 0, out: `${head}${tables.join("\n\n")}\n` };
  }, surroundings);
}

const cannot = (problem: string): Answer => ({
  code: 1,
  err: `There is nothing to explain: ${problem}\n`,
});

type Row = readonly [name: string, value: string, from: string];

function rowsOf({ definition, sources }: Reviewer): readonly Row[] {
  const { kinds, paths, closedPaths, limits, verifier } = definition;
  /** `inFile` turns the unit of a run into the one people write. */
  const from = (source: Source, inFile = (value: number) => value): string => {
    const file =
      sources.file === undefined ? SETTINGS_FILE : placeOf(sources.file);
    switch (source.from) {
      case "release":
      case "service settings":
      case "command line":
        return source.from;
      case "settings file":
        return file;
      case "ceiling":
        return `ceiling of the release. ${file} asks for ${inFile(source.asked)}`;
    }
  };
  const minutes = (ms: number): number => ms / 60_000;
  const dollars = (micro: number): number => micro / 1_000_000;
  return [
    ["reviewer", definition.id, `the definition ${definition.uses}`],
    ["mode", definition.mode, from(sources.mode)],
    ["model", definition.model, from(sources.model)],
    ["effort", definition.effort, "release"],
    ...kinds.map((kind, at): Row => [at === 0 ? "kinds" : "", kind, "release"]),
    ...paths.map((path, at): Row => [
      at === 0 ? "paths" : "",
      showInvisible(path),
      from(sources.paths[at] ?? { from: "release" }),
    ]),
    ...closedPaths.map((path, at): Row => [
      at === 0 ? "closedPaths" : "",
      showInvisible(path),
      from(sources.closedPaths[at] ?? { from: "release" }),
    ]),
    ["maxFindings", String(definition.maxFindings), from(sources.maxFindings)],
    [
      "usdPerRun",
      String(dollars(limits.microDollars)),
      from(sources.limits.microDollars, dollars),
    ],
    [
      "minutes",
      String(minutes(limits.timeMs)),
      from(sources.limits.timeMs, minutes),
    ],
    ["turns", String(limits.turns), from(sources.limits.turns)],
    ["verifier", verifier.model, "release"],
    ["", `effort ${verifier.effort}`, "release"],
  ];
}

/** Nobody but the repository says these. One that is as it always is may have been written, too. */
const rowsOfWishes = ({ language, skipLabel, branches }: Wishes): Row[] =>
  [
    ["language", language, language === NO_WISHES.language],
    ["skipLabel", skipLabel, skipLabel === NO_WISHES.skipLabel],
    [
      "branches",
      ["the main branch", ...branches].join(", "),
      branches.length === 0,
    ],
  ].map(([name, value, isDefault]): Row => [
    String(name),
    String(value),
    isDefault === true ? "default" : SETTINGS_FILE,
  ]);

function table(rows: readonly Row[]): string {
  const wide = (at: 0 | 1): number =>
    Math.max(...rows.map((row) => row[at].length)) + 2;
  const [first, second] = [wide(0), wide(1)];
  return rows
    .map(
      ([name, value, from]) => name.padEnd(first) + value.padEnd(second) + from,
    )
    .join("\n");
}
