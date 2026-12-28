import { createHash } from "node:crypto";
import type { Change } from "../git/change/change.ts";
import { linesOf } from "./check.ts";
import type { Finding } from "./finding.ts";

/**
 * By this a finding is known again after a push. It is made of the file, the kind and the text of the
 * lines without their spacing. So it stays when the lines move, or when the finding comes in other
 * words, and it goes when somebody writes the lines anew.
 */
export function identityOf({ kind, place }: Finding, change: Change): string {
  const text = (linesOf(place, change)?.texts ?? [])
    .join("")
    .replace(/\s+/g, "");
  return createHash("sha256")
    .update(JSON.stringify([place.path, kind, text]))
    .digest("hex")
    .slice(0, 32);
}
