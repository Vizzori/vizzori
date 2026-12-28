import { withoutKeys } from "./keys.ts";
import { showInvisible, type UntrustedText } from "../untrusted.ts";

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
   * Puts texts of strangers into one quotation, below lines of our own. A host takes a quotation for
   * code: it shows no picture and no link in it.
   *
   * Each text is cleaned alone, so what is planted in one of them takes nothing away from the next.
   */
  static quoting(
    texts: readonly UntrustedText[],
    { above, most }: { readonly above: string; readonly most: number },
  ): SafeText {
    const all = texts.map(({ untrusted }) => clean(untrusted)).join("\n\n");
    // Only now: half a key does not look like one any more.
    const text =
      all.length <= most
        ? all
        : `${all.slice(0, most).toWellFormed()}\n[The rest is in the record.]`;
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

/**
 * Takes away what a host would carry out or pass on. The documentation of neither host says that a
 * quotation protects from a command or a mention, and other programs that watch a pull request read
 * the text as it is. So there is none left in it.
 */
function clean(text: string): string {
  return (
    withoutKeys(showInvisible(text.replace(/\r\n?/g, "\n")))
      // A command, such as `/approve`, counts at the start of a line.
      .replace(/^([^\S\n]*)(?=\/)/gm, "$1· ")
      // A name after a letter is an address of a mailbox, and calls nobody.
      .replace(/(?<!\w)@(?=\w)/g, "@·")
  );
}
