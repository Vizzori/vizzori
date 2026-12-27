import { parseDocument } from "yaml";
import { fits, problemWith, type Shape } from "../shape/shape.ts";

export type Refused = { readonly ok: false; readonly problem: string };

export type ReadFile<T> =
  { readonly ok: true; readonly fields: T; readonly task: string } | Refused;

/** Fields in YAML between two lines of `---`, then the task text. */
export function parseFile<T>(text: string, shape: Shape<T>): ReadFile<T> {
  const [, head, task = ""] = /^---\n(.*?)\n---\n(.*)$/s.exec(text) ?? [];
  if (head === undefined)
    return refused("the file must begin with fields between two lines of ---");
  if (task.trim() === "") return refused("the task text is missing");
  const document = parseDocument(head);
  const [mistake] = [...document.errors, ...document.warnings];
  if (mistake !== undefined) return refused(mistake.message);
  const fields: unknown = document.toJS();
  return fits(fields, shape)
    ? { ok: true, fields, task: task.trim() }
    : refused(problemWith(fields, shape) ?? "it cannot be read");
}

export function refused(problem: string): Refused {
  return { ok: false, problem };
}
