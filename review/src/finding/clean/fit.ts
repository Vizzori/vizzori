const NOTE = "[The rest is in the record.]";

/** The paragraphs of one quotation, and the texts of each of them. */
export type Quotation = readonly (readonly string[])[];

/**
 * Puts the paragraphs of each quotation together so that all of them take at most so many characters.
 * Only the longest texts are cut, all to the same length. Cut at the end, one long text would push out
 * all that comes after it: other findings, the model and the price.
 */
export function fitInto(
  most: number,
  quotations: readonly Quotation[],
): readonly string[] {
  const whole = quotations.map(together);
  if (lengthOf(whole) <= most) return whole;
  const lengths = quotations.flat(2).map(({ length }) => length);
  const between = lengthOf(whole) - sumOf(lengths);
  const each = fairShare(lengths, most - between);
  const cut = quotations.map((paragraphs) =>
    together(
      paragraphs.map((texts) => texts.map((text) => shortened(text, each))),
    ),
  );
  if (lengthOf(cut) <= most) return cut;
  // So many texts that no share is left for them. A host must take the message all the same.
  let left = most;
  return cut.map((text) => {
    const part = left <= 0 ? "" : shortened(text, left);
    left -= part.length;
    return part;
  });
}

const sumOf = (numbers: readonly number[]): number =>
  numbers.reduce((sum, one) => sum + one, 0);

const lengthOf = (texts: readonly string[]): number =>
  sumOf(texts.map(({ length }) => length));

const together = (paragraphs: Quotation): string =>
  paragraphs.map((texts) => texts.join("\n")).join("\n\n");

/** The length to which the longest are cut. What the short ones leave over goes to the others. */
function fairShare(lengths: readonly number[], room: number): number {
  let left = room;
  let waiting = lengths.length;
  for (const length of lengths.toSorted((one, other) => one - other)) {
    if (length > left / waiting) break;
    left -= length;
    waiting -= 1;
  }
  return Math.floor(left / waiting);
}

/** The note stands where the text ends, and as far to the right. */
function shortened(text: string, most: number): string {
  if (text.length <= most) return text;
  const note = `\n${/^ */.exec(text)?.[0] ?? ""}${NOTE}`;
  return `${text.slice(0, Math.max(0, most - note.length)).toWellFormed()}${note}`;
}
