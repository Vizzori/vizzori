import { withoutKeys } from "./keys.ts";
import { showInvisible, type UntrustedText } from "../untrusted.ts";
import { fitInto } from "./fit.ts";

/** A piece of a message: words of our own, or a quotation of what somebody else wrote. */
export type Part =
  | { readonly ours: string }
  /** Paragraphs, and the texts of each. */
  | { readonly quoted: readonly (readonly UntrustedText[])[] };

export interface Room {
  /** Characters of all quotations together. */
  readonly most: number;
  /** Characters of a line. A host breaks no line of a quotation, and people would have to scroll. */
  readonly width: number;
}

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
   * Puts parts of our own and quotations of strangers below each other. A host takes a quotation for
   * code: it shows no picture and no link in it.
   *
   * Each paragraph is cleaned alone, so what is planted in one of them takes nothing away from the next.
   */
  static composing(parts: readonly Part[], { most, width }: Room): SafeText {
    // Cut only when all is clean: half a key does not look like one any more. And only when the lines
    // are broken: each of them begins with the spaces of the first, and that takes room, too.
    const quoted = fitInto(
      most,
      parts.map((part) =>
        "ours" in part
          ? []
          : part.quoted.map((texts) =>
              cleanParagraph(texts).map((text) => wrapped(text, width)),
            ),
      ),
    );
    return new SafeText(
      parts
        .map((part, at) =>
          "ours" in part ? part.ours : fenced(quoted[at] ?? ""),
        )
        .join("\n\n"),
    );
  }

  reveal(): string {
    return this.#text;
  }
}

/** Only a line with as many marks ends a quotation, and there is none in it. */
function fenced(text: string): string {
  const longest = (text.match(/`+/g) ?? []).reduce(
    (marks, { length }) => Math.max(marks, length),
    2,
  );
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

/** Breaks lines between words. A longer word, such as a path, keeps its line. */
function wrapped(text: string, width: number): string {
  const lines = text.split("\n").map((line) => {
    if (line.length <= width) return line;
    const [space = ""] = /^ */.exec(line) ?? [];
    // A deeper one would leave no room for words in the lines below.
    const below = space.slice(0, width / 2);
    let length = 0;
    return line
      .slice(space.length)
      .split(" ")
      .map((word) => {
        const fits = length === 0 || length + 1 + word.length <= width;
        const before = length === 0 ? space : fits ? " " : `\n${below}`;
        length = (fits ? length : 0) + before.length + word.length;
        return before + word;
      })
      .join("");
  });
  // What stood in the middle of a line may begin one now.
  return withoutCommands(lines.join("\n"));
}

/** A command, such as `/approve`, counts at the start of a line. */
const withoutCommands = (text: string): string =>
  text.replace(/^([^\S\n]*)(?=\/)/gm, "$1· ");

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
  const shown = withoutKeys(showInvisible(text.replace(/\r\n?/g, "\n")))
    // The marks around the quotation are one more than the longest row in it. A row of hundreds
    // would take that room twice more, and the host would refuse the message.
    .replace(LONG_ROW, `${"`".repeat(MAX_ROW)}…`)
    // By such a line we know our own message, and what it remembers.
    .replace(/<!--(?=\s*vizzori:)/gi, "<!·--")
    // A name after a letter is an address of a mailbox, and calls nobody.
    .replace(/(?<!\w)@(?=\w)/g, "@·");
  return withoutCommands(shown);
}
