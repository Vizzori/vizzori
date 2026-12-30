import type { Environment, ReadVariable } from "../access/access.ts";

/**
 * How long we wait by ourselves before something is asked once more, in milliseconds. A pause that
 * somebody else asks for is not here: it is never cut short.
 */
export interface OwnPauses {
  /** Before each further attempt, when a code host did not answer. */
  readonly noAnswer: readonly number[];
  /** Before a pull request is read again. A host may know of a push before its git does. */
  readonly gitBehind: readonly number[];
  /** Before each further look for a comment that was just written. A list may need a moment for it. */
  readonly listBehind: readonly number[];
  /** Before a model is asked for the second time. Each pause after it is twice as long. */
  readonly model: number;
}

const OWN_PAUSES: OwnPauses = {
  noAnswer: [1_000, 3_000],
  gitBehind: [3_000, 9_000],
  listBehind: [1_000, 3_000],
  model: 3_000,
};

export const PAUSE_PERCENT = "VIZZORI_PAUSE_PERCENT";

/** Longer for a host whose git is far behind, and shorter where nobody has to be spared. */
export function readOwnPauses(
  environment: Environment,
): ReadVariable<OwnPauses> {
  const percent = environment[PAUSE_PERCENT] || "100";
  if (!/^([1-9]\d{0,2}|1000)$/.test(percent))
    return {
      ok: false,
      problem: `${PAUSE_PERCENT} must be a whole number from 1 to 1000.`,
    };
  const part = (ms: number): number => (ms * Number(percent)) / 100;
  const { noAnswer, gitBehind, listBehind, model } = OWN_PAUSES;
  return {
    ok: true,
    value: {
      noAnswer: noAnswer.map(part),
      gitBehind: gitBehind.map(part),
      listBehind: listBehind.map(part),
      model: part(model),
    },
  };
}
