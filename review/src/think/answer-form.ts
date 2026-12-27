import type { AnswerSchema } from "../model/question.ts";
import { fits, problemWith, type Shape } from "../shape/shape.ts";

/** The model is told the schema. What it answers is checked all the same. */
export interface AnswerForm<T> {
  readonly schema: AnswerSchema;
  read(text: string): FormRead<T>;
}

export type FormRead<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: string };

/**
 * Reads an answer that has to be one object of this shape. `words` are the fields that hold a word of
 * a list: models up to 5.5 may write one with a capital letter, and the provider lets it by.
 */
export function readAnswer<T>(
  text: string,
  shape: Shape<T>,
  words: readonly string[],
): FormRead<T> {
  const answer = parse(text, words);
  return fits(answer, shape)
    ? { ok: true, value: answer }
    : {
        ok: false,
        problem: problemWith(answer, shape) ?? "it cannot be read",
      };
}

function parse(text: string, words: readonly string[]): unknown {
  try {
    return JSON.parse(text, (name, value: unknown) =>
      words.includes(name) && typeof value === "string"
        ? value.toLowerCase()
        : value,
    );
  } catch {
    // Not JSON at all. No object is what the caller refuses.
    return undefined;
  }
}
