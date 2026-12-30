import { endOf, handedBy } from "../../flow/engine/reading.ts";
import {
  nameOf,
  type Entry,
  type Handed,
  type LeftOut,
  type Outcome,
} from "../../flow/journal.ts";

/** What two of the programs of a review do, as far as the journal tells. They ask no model. */

/** Two reviewers that found the same have found one thing, and it is verified once. */
export function sortIn(journal: readonly Entry[]): Outcome {
  const came = handedBy("look", journal);
  const single = [...Map.groupBy(came, ({ item }) => item).values()].flatMap(
    ([first, ...repeats]): Handed[] =>
      first === undefined
        ? []
        : [
            {
              ...first,
              from: [first, ...repeats].flatMap(({ from }) => from),
            },
          ],
  );
  return {
    status: "ok",
    microDollars: 0,
    handed: single,
    numbers: { "came in": came.length, repeats: came.length - single.length },
  };
}

/** Only what a verifier confirmed is a defect, and a message shows at most so many. */
export function selectIn(journal: readonly Entry[], most: number): Outcome {
  const handed: Handed[] = [];
  const left: LeftOut[] = [];
  for (const { item, about } of handedBy("sort", journal)) {
    const { verdict, by } = verdictOn(item, journal);
    if (verdict !== "confirmed") left.push({ item, why: verdict });
    else if (handed.length >= most) left.push({ item, why: "over the limit" });
    else
      handed.push({
        item,
        ...(about === undefined ? {} : { about }),
        from: by === undefined ? [] : [by],
      });
  }
  return {
    status: "ok",
    microDollars: 0,
    handed,
    left,
    numbers: { shown: handed.length, "left out": left.length },
  };
}

/**
 * The first clear answer about a finding, and which run gave it. One that comes later does not change
 * it, and "unsure" is what stays when nobody had a clear one.
 */
export function verdictOn(
  item: string,
  journal: readonly Entry[],
): { readonly verdict: string; readonly by: string | undefined } {
  let unsure: string | undefined;
  for (const entry of journal) {
    if (entry.kind !== "planned") continue;
    const { run } = entry;
    if (run.step !== "verify" || run.item !== item) continue;
    const end = endOf(run, journal);
    if (end?.status !== "ok" && end?.status !== "partial") continue;
    if (end.verdict === "unsure") unsure ??= nameOf(run);
    else if (end.verdict !== undefined)
      return { verdict: end.verdict, by: nameOf(run) };
  }
  return unsure === undefined
    ? { verdict: "not verified", by: undefined }
    : { verdict: "unsure", by: unsure };
}
