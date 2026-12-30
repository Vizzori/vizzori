/**
 * Text that a model or a stranger wrote. It may hold a command, a mention or a key, so it is not a
 * plain string: whoever prints it has to open it, and decides there how it becomes safe.
 */
export interface UntrustedText {
  readonly untrusted: string;
}

/**
 * Everything that takes no place on a screen, or changes what is around it: characters without a
 * width, ones that turn the direction of text, and control characters, except a tab and a line break.
 * A carriage return alone looks like a line break to some, so it could begin a line of its own.
 */
const INVISIBLE =
  /[\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]|(?![\t\n\r])\p{Cc}|\r(?!\n|$)/gu;

/** Puts a mark such as `[U+200B]` in place of each invisible character. Nothing else changes. */
export function showInvisible(text: string): string {
  return text.replace(INVISIBLE, (character) => {
    const code = character.codePointAt(0) ?? 0;
    return `[U+${code.toString(16).toUpperCase().padStart(4, "0")}]`;
  });
}
