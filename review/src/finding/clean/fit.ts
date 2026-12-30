const NOTE = "[The rest is in the record.]";

/**
 * Puts paragraphs together so that they take at most so many characters. Only the longest texts are cut,
 * all to the same length. Cut at the end, one long text would push out all that comes after it: other
 * findings, the model and the price.
 */
export function fitInto(
  most: number,
  paragraphs: readonly (readonly string[])[],
): string {
  const whole = together(paragraphs);
  if (whole.length <= most) return whole;
  const lengths = paragraphs.flat().map(({ length }) => length);
  const between = whole.length - lengths.reduce((sum, one) => sum + one, 0);
  const each = fairShare(lengths, most - between);
  const cut = together(
    paragraphs.map((texts) => texts.map((text) => shortened(text, each))),
  );
  // So many texts that no share is left for them. A host must take the message all the same.
  return cut.length <= most ? cut : shortened(cut, most);
}

const together = (paragraphs: readonly (readonly string[])[]): string =>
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
