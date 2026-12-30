import { runGit, type GitProgram } from "../process.ts";

/**
 * The oldest git that can do what we ask of it. `--no-lazy-fetch` came with 2.45, and
 * `--attr-source` with 2.41. An older one answers both with "unknown option", which reads as if a
 * commit were not there.
 */
const NEEDED = { major: 2, minor: 45 };

/** Why git cannot do the work here, for a person. Without a problem there is nothing to say. */
export async function gitProblem(
  where: { readonly folder: string; readonly program: GitProgram },
  signal: AbortSignal,
): Promise<string | undefined> {
  const needed = `Git ${NEEDED.major}.${NEEDED.minor} or newer is needed`;
  try {
    const answer = await runGit(
      { ...where, args: ["version"], maxBytes: 1_000 },
      signal,
    );
    const said = answer.kind === "ended" ? answer.out.toString("utf8") : "";
    const version = versionIn(said);
    if (version === undefined)
      return `${needed}, and this one does not say which it is.`;
    return isEnough(version)
      ? undefined
      : `${needed}, and this is ${version.text}.`;
  } catch (error) {
    if (signal.aborted) return "it was stopped.";
    return `${needed}. ${error instanceof Error ? error.message : String(error)}`;
  }
}

interface Version {
  readonly major: number;
  readonly minor: number;
  readonly text: string;
}

/** `git version 2.51.0.windows.2`, or `git version 2.39.5 (Apple Git-154)`. */
function versionIn(said: string): Version | undefined {
  const [, text, major, minor] =
    /^git version ((\d+)\.(\d+)[\w.-]*)/.exec(said) ?? [];
  return text === undefined
    ? undefined
    : { text, major: Number(major), minor: Number(minor) };
}

const isEnough = ({ major, minor }: Version): boolean =>
  major > NEEDED.major || (major === NEEDED.major && minor >= NEEDED.minor);
