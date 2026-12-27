import { createHash } from "node:crypto";
import { join } from "node:path";
import type { PullRequestPlace } from "../host/code-host.ts";

/** Where the code of one pull request lies on this computer, and the names of its commits there. */
export interface KeptCode {
  /** A bare repository. Every pull request of a project lies in the same one. */
  readonly folder: string;
  readonly head: string;
  readonly base: string;
  readonly main: string;
}

/** Whoever fetches the code and whoever reads it later come to the same place without asking. */
export function keptCode(state: string, place: PullRequestPlace): KeptCode {
  const names = `refs/vizzori/${place.number}`;
  return {
    folder: join(state, "code", folderFor(place)),
    head: `${names}/head`,
    base: `${names}/base`,
    main: `${names}/main`,
  };
}

/** The hash keeps apart what a name of a folder cannot, such as the same project on two hosts. */
function folderFor({ project, code }: PullRequestPlace): string {
  const hash = createHash("sha256").update(code.url).digest("hex");
  return `${project.replaceAll("/", "-").slice(-60)}-${hash.slice(0, 12)}`;
}
