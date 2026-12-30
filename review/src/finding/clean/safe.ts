import { withoutKeys } from "./keys.ts";
import { showInvisible, type UntrustedText } from "../untrusted.ts";
import { fitInto } from "./fit.ts";

/**
 * Text that may go to a code host. There is one way to make it, so text nobody looked at does not
 * compile where something is written.
 */
export class SafeText {
  readonly #text: string;

  private constructor(text: string) {
    this.#text = text;
  }

  /**
   * Puts paragraphs of strangers into one quotation, below lines of our own. A host takes a quotation
   * for code: it shows no picture and no link in it.
   *
   * Each paragraph is cleaned alone, so what is planted in one of them takes nothing away from the next.
   */
  static quoting(
    paragraphs: readonly (readonly UntrustedText[])[],
    { above, most }: { readonly above: string; readonly most: number },
  ): SafeText {
    // Cut only when all is clean: half a key does not look like one any more.
    const text = fitInto(most, paragraphs.map(cleanParagraph));
    // Only a line with as many marks ends the quotation, and there is none in it.
    const longest = (text.match(/`+/g) ?? []).reduce(
      (marks, { length }) => Math.max(marks, length),
      2,
    );
    const fence = "`".repeat(longest + 1);
    return new SafeText(`${above}\n\n${fence}text\n${text}\n${fence}`);
  }

  reveal(): string {
    return this.#text;
  }
}

/** Its texts stay apart, so that a long one can be cut without the ones after it. */
function cleanParagraph(texts: readonly UntrustedText[]): readonly string[] {
  const each = texts.map(({ untrusted }) => clean(untrusted));
  if (each.length === 1) return each;
  // A key may begin in one text and end in the next. Then it is in neither of them.
  const whole = clean(texts.map(({ untrusted }) => untrusted).join("\n"));
  return whole === each.join("\n") ? each : [whole];
}

const MAX_ROW = 10;
const LONG_ROW = new RegExp(`\`{${MAX_ROW + 1},}`, "g");

/**
 * Takes away what a host would carry out or pass on. The documentation of neither host says that a
 * quotation protects from a command or a mention, and other programs that watch a pull request read
 * the text as it is. So there is none left in it.
 */
function clean(text: string): string {
  return (
    withoutKeys(showInvisible(text.replace(/\r\n?/g, "\n")))
      // The marks around the quotation are one more than the longest row in it. A row of hundreds
      // would take that room twice more, and the host would refuse the message.
      .replace(LONG_ROW, `${"`".repeat(MAX_ROW)}…`)
      // A command, such as `/approve`, counts at the start of a line.
      .replace(/^([^\S\n]*)(?=\/)/gm, "$1· ")
      // A name after a letter is an address of a mailbox, and calls nobody.
      .replace(/(?<!\w)@(?=\w)/g, "@·")
  );
}
