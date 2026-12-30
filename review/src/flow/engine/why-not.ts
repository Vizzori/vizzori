import type { Flow, Step } from "../flow.ts";
import {
  branchOf,
  type Entry,
  type Run,
  type Stopped,
  type Terms,
  type WhyNot,
} from "../journal.ts";
import { underWay } from "./reading.ts";

/**
 * Whether a stop ends this step, or keeps it from starting. A person who stopped a task still gets its
 * message. What a newer task replaces, nobody waits for.
 */
function endedBy(
  { by }: Stopped,
  { always = false }: Pick<Step, "always">,
): boolean {
  return by !== "a person" || !always;
}

interface Standing {
  readonly failed: boolean;
  readonly stopped: Stopped | undefined;
  /** Whether the time of the task is used up. */
  readonly late: boolean;
  /** What the settings do not say about this step. */
  readonly lack: WhyNot | undefined;
  /** Whether they leave out something about any step. */
  readonly unfit: boolean;
}

export function whyNot(step: Step, so: Standing): WhyNot | undefined {
  if (so.stopped && endedBy(so.stopped, step)) return "stopped";
  if (so.lack !== undefined) return so.lack;
  if (so.late && step.by === "agent") return "no time";
  if (step.always) return undefined;
  if (so.unfit) return "another step cannot start";
  return so.failed ? "a step before it failed" : undefined;
}

/** What a step needs from the terms and does not find there. */
export function lackOf({ id, each }: Step, terms: Terms): WhyNot | undefined {
  const { lists, limits } = terms;
  let limited = limits[id] !== undefined;
  // What an earlier step will hand on is not known yet, so then only the limit of the step helps.
  if (each && "list" in each) {
    const items = lists[each.list];
    if (items === undefined) return "the settings have no list for it";
    limited ||= items.every(({ item }) => limits[branchOf({ step: id, item })]);
  }
  return limited ? undefined : "the settings have no limit for it";
}

/** The runs under way that a stop ends. */
export function haltedBy(
  stopped: Stopped,
  flow: Flow,
  journal: readonly Entry[],
): readonly Run[] {
  return underWay(journal).filter(({ step }) =>
    endedBy(stopped, flow.steps.find(({ id }) => id === step) ?? {}),
  );
}

/** The runs under way that end when the time of the task is used up. A program ends soon by itself. */
export function lateIn(flow: Flow, journal: readonly Entry[]): readonly Run[] {
  const agents = flow.steps.filter(({ by }) => by === "agent");
  return underWay(journal).filter(({ step }) =>
    agents.some(({ id }) => id === step),
  );
}
