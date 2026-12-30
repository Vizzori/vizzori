/** Where the one word of a line stands. */
interface Found {
  readonly word: string;
  readonly start: number;
}

/** How programs write the end of a line: in a text, between two texts, and on a page. */
const BREAK =
  /\\[nrt]|<br ?\/?>|(?<![\w+/])(?:vb(?:Cr|Lf|CrLf|NewLine|Tab)|PHP_EOL|chr\(1[03]\))(?![\w+/])/gi;
const NUMBER = /^\s{0,20}\d{1,6} ?[:|.)]?\s/;
/**
 * What joins the lines of a key in some language. No sign that opens something is among them, and none
 * that calls something: a line with those is code.
 */
const SIGNS = /^[\s"'`+*#/<>,;.|&\\_)\]]*$/;
const WORD = /^[A-Za-z0-9+/]+={0,2}$/;
const LETTER = /[A-Za-z0-9]/;

const blank = (text: string): string => " ".repeat(text.length);

/**
 * The word of a line that has only one, with nothing but signs around it. One look from each side finds
 * it, since a pattern for all of it takes long for a line of such signs alone.
 */
export function wordIn(line: string): Found | undefined {
  const bare = line.replace(BREAK, blank).replace(NUMBER, blank);
  let start = bare.search(LETTER);
  if (start === -1) return undefined;
  let end = bare.length;
  while (!LETTER.test(bare.charAt(end - 1))) end -= 1;
  while (start > 0 && isOfKey(bare.charAt(start - 1))) start -= 1;
  while (end < bare.length && isOfKey(bare.charAt(end))) end += 1;
  for (let most = 2; most > 0 && bare.charAt(end) === "="; most -= 1) end += 1;
  const word = bare.slice(start, end);
  return WORD.test(word) &&
    SIGNS.test(bare.slice(0, start)) &&
    SIGNS.test(bare.slice(end))
    ? { word, start }
    : undefined;
}

const isOfKey = (sign: string): boolean => sign === "+" || sign === "/";

export const replaced = (
  line: string,
  { word, start }: Found,
  by: (word: string) => string,
): string => line.slice(0, start) + by(word) + line.slice(start + word.length);

/** As chance makes them. A long name of a program seldom has all three. */
export const isMixed = (word: string): boolean =>
  /\d/.test(word) && /[A-Z]/.test(word) && /[a-z]/.test(word);
