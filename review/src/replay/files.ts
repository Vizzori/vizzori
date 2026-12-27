import { createHash } from "node:crypto";

/** A name made from all of it: other parts, another name. */
export function shortName(parts: readonly unknown[]): string {
  return createHash("sha256")
    .update(JSON.stringify(parts))
    .digest("hex")
    .slice(0, 12);
}

/** Nothing is there yet. Every other trouble with a file is one. */
export function isAbsent(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Not JSON at all. Nothing is what the caller refuses.
    return undefined;
  }
}
