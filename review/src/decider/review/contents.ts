import { NEVER_SILENT } from "../../finding/finding.ts";
import { endOf, handedBy } from "../../flow/engine/engine.ts";
import {
  branchOf,
  type Entry,
  type LeftOut,
  type Outcome,
} from "../../flow/journal.ts";
import { verdictOn } from "./programs.ts";

/** What the message about a review has to say, without its words. */
export interface Contents {
  readonly end: "ok" | "partial" | "failed" | "stopped" | "under way";
  readonly shown: readonly string[];
  readonly leftOut: readonly LeftOut[];
  /** Not confirmed, and still named, by the kind alone: a person must hear that there was one. */
  readonly named: readonly { readonly kind: string; readonly why: string }[];
  /** What did not happen, or only in part, by the name of its branch. */
  readonly gaps: readonly { readonly branch: string; readonly why: string }[];
  /** How many runs worked for each reviewer. */
  readonly runs: Readonly<Record<string, number>>;
}

export function contentsOf(journal: readonly Entry[]): Contents {
  const found = handedBy("sort", journal);
  const shown = handedBy("select", journal).map(({ item }) => item);
  const verdicts = found.map(({ item, about }) => {
    const { verdict } = verdictOn(item, journal);
    return { item, about, verdict };
  });
  const selected = journal.flatMap((entry) =>
    entry.kind === "ended" &&
    entry.run.step === "select" &&
    entry.outcome.status === "ok"
      ? (entry.outcome.left ?? [])
      : [],
  );
  const closed = journal.find((entry) => entry.kind === "closed");
  return {
    end: closed?.end ?? "under way",
    shown,
    leftOut: verdicts
      .filter(({ item }) => !shown.includes(item))
      .map(
        ({ item, verdict }) =>
          selected.find((one) => one.item === item) ?? {
            item,
            // A review that did not reach its end shows nothing, whatever was confirmed in it.
            why: verdict === "confirmed" ? "the review did not end" : verdict,
          },
      ),
    named: verdicts.flatMap(({ about, verdict }) =>
      verdict !== "confirmed" && NEVER_SILENT.some((kind) => kind === about)
        ? [{ kind: about ?? "", why: verdict }]
        : [],
    ),
    gaps: gapsIn(journal),
    runs: runsIn(journal),
  };
}

function gapsIn(journal: readonly Entry[]): Contents["gaps"] {
  const last = new Map<string, string | undefined>();
  for (const entry of journal) {
    if (entry.kind === "planned")
      last.set(branchOf(entry.run), gapIn(endOf(entry.run, journal)));
    // When an earlier run of this branch left a gap, the reason it was not closed is the newer one.
    if (entry.kind === "not started") last.set(branchOf(entry), entry.why);
  }
  return [...last].flatMap(([branch, why]) =>
    why === undefined ? [] : [{ branch, why }],
  );
}

function gapIn(outcome: Outcome | undefined): string | undefined {
  if (outcome === undefined) return "under way";
  switch (outcome.status) {
    case "ok":
      return missingIn(outcome.missing);
    case "partial":
    case "failed":
      return outcome.about === undefined
        ? outcome.cause
        : `${outcome.cause}: ${outcome.about}`;
    case "cancelled":
      return "stopped";
    case "lost":
      return "nobody knows how it ended";
  }
}

const missingIn = (missing: readonly string[] = []): string | undefined =>
  missing.length === 0 ? undefined : `missing: ${missing.join(", ")}`;

function runsIn(journal: readonly Entry[]): Contents["runs"] {
  const runs: Record<string, number> = {};
  for (const entry of journal) {
    if (entry.kind !== "planned" || entry.run.step !== "look") continue;
    const { item = "" } = entry.run;
    runs[item] = (runs[item] ?? 0) + 1;
  }
  return runs;
}
