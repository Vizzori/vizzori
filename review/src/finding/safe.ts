import type { UntrustedText } from "./untrusted.ts";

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
   * Puts text of a stranger into a quotation, below lines of our own. A host takes a quotation for
   * code: it shows no picture and no link in it, and notifies nobody.
   */
  static quoting(quoted: UntrustedText, above: string): SafeText {
    // A command of GitLab, such as `/approve`, counts at the start of a line. Its documentation does
    // not say that a quotation protects from it, so no line starts with one.
    const text = quoted.untrusted.replace(/^([ \t]*)(?=\/)/gm, "$1· ");
    const longest = Math.max(
      2,
      ...(text.match(/`+/g) ?? []).map(({ length }) => length),
    );
    // Only a line with as many marks ends the quotation, and there is none in it.
    const fence = "`".repeat(longest + 1);
    return new SafeText(`${above}\n\n${fence}text\n${text}\n${fence}`);
  }

  reveal(): string {
    return this.#text;
  }
}
