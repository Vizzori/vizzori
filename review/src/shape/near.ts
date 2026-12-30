/**
 * How many slips of the pen lead from one name to the other: a letter too much, too few or another one, or
 * two that changed places. Nobody writes names long enough for this to take time, so longer ones count as far.
 */
export function slipsBetween(one: string, other: string): number {
  if (Math.max(one.length, other.length) > MOST_LETTERS) return Infinity;
  const from = one.toLowerCase();
  const to = other.toLowerCase();
  /** For the letters read so far, and for one and for two less. */
  let before: readonly number[] = [];
  let last: readonly number[] = Array.from(
    { length: to.length + 1 },
    (_, at) => at,
  );
  for (let row = 1; row <= from.length; row += 1) {
    const next = [row];
    for (let at = 1; at <= to.length; at += 1) {
      const same = from[row - 1] === to[at - 1];
      const swapped =
        from[row - 1] === to[at - 2] && from[row - 2] === to[at - 1];
      next.push(
        Math.min(
          (last[at] ?? Infinity) + 1,
          (next[at - 1] ?? Infinity) + 1,
          (last[at - 1] ?? Infinity) + (same ? 0 : 1),
          swapped ? (before[at - 2] ?? Infinity) + 1 : Infinity,
        ),
      );
    }
    before = last;
    last = next;
  }
  return last[to.length] ?? Infinity;
}

const MOST_LETTERS = 60;

/** The one that was probably meant, or nothing when each would be a guess. */
export function nearest(
  name: string,
  known: readonly string[],
): string | undefined {
  const [first] = known
    .map((one) => ({ one, slips: slipsBetween(name, one) }))
    .toSorted((one, other) => one.slips - other.slips);
  return first !== undefined && first.slips <= Math.min(3, name.length / 3)
    ? first.one
    : undefined;
}
