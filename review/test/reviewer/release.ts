import { readRelease } from "../../src/collect/settings/service.ts";

const read = await readRelease(undefined);
if (!read.ok) throw new Error(read.problem);

/** As it is shipped, with nothing set by anybody. */
export const RELEASE = read.release;
export const MODELS = RELEASE.models;
const [bugs] = RELEASE.reviewers;
if (bugs === undefined) throw new Error("no reviewer is shipped");
export const BUGS = bugs.definition;
