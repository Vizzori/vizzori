import type { News, Shown } from "./shown.ts";

/** What left the message together with those who had found it. */
export interface Gone {
  /** Those that the settings turn off. */
  readonly off: readonly string[];
  /** Those that are not in the settings any more. */
  readonly removed: readonly string[];
  readonly findings: number;
}

type Named = Pick<Shown, "by">;

/** Only the reviewers that are on have a say about what they found together with others. */
export const saidByThoseThere = (
  shown: readonly Shown[],
  there: ReadonlySet<string>,
): readonly Shown[] =>
  shown.map((one) => {
    const by = one.by.filter((name) => there.has(name));
    // One that nobody else found is still compared: another reviewer may find it now.
    return by.length === 0 ? one : { ...one, by };
  });

/**
 * Takes out what only reviewers found that are off or not in the settings any more. They do not look
 * again, so nobody could say that it is not there any more. One that is turned on again finds it anew.
 */
export function withoutGone(
  { news, shown }: { readonly news: News; readonly shown: readonly Shown[] },
  there: ReadonlySet<string>,
  off: ReadonlySet<string>,
): {
  readonly news: News;
  readonly shown: readonly Shown[];
  readonly gone: Gone;
} {
  // Of one that was not found again, and of one that an older version remembers, nobody is named.
  const isGone = ({ by }: Named): boolean =>
    by.length > 0 && !by.some((name) => there.has(name));
  const stays = (one: Named): boolean => !isGone(one);
  const left = shown.filter(isGone);
  const names = [...new Set(left.flatMap(({ by }) => by))];
  return {
    news: { ...news, earlier: news.earlier.filter(stays) },
    shown: shown.filter(stays),
    gone: {
      off: names.filter((name) => off.has(name)),
      removed: names.filter((name) => !off.has(name)),
      findings: left.length,
    },
  };
}
