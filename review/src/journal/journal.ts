import { stopIn, unpricedIn } from "../flow/engine/reading.ts";
import type { Entry, Origin, Stopped, Terms } from "../flow/journal.ts";
import type { Span, Stamp, Written } from "../flow/written.ts";
import { objectOf, WHOLE_NUMBER } from "../shape/shape.ts";
import {
  addEntries,
  checked,
  clockOf,
  hasNewer,
  ledSince,
  readEntries,
  spentToday,
  withoutPrice,
} from "./kept.ts";
import type { Database } from "./postgres/database.ts";
import type { Row, Shift } from "./postgres/shift.ts";

/** One task as it is kept, for the one who leads it. */
export interface Task {
  /** `T42` */
  readonly name: string;
  /** As they were when the task was opened. */
  readonly entries: readonly Written[];
  /** When a core led since it began, the oldest first. */
  readonly led: readonly Span[];
  /** When they were read, by the same clock as their own times, and by which core. */
  readonly now: Stamp;
  /** Adds to its journal, and waits as long as the database does not answer. Gives the tag it has there. */
  write(entries: readonly Entry[]): Promise<string>;
  /** Says that nobody here leads it any more although it has not ended, so it may be found again. */
  leave(): void;
}

/** A task whose journal this release cannot read. Nobody leads it until a release comes that can. */
export interface SetAside {
  readonly name: string;
  /** One line for whoever runs the service. */
  readonly line: string;
}

export type Found =
  /** By whoever gets this, and by nobody else until they leave it. */
  | { readonly is: "to lead"; readonly task: Task }
  | { readonly is: "led already"; readonly name: string }
  | {
      readonly is: "over";
      readonly name: string;
      readonly stopped: Stopped | undefined;
    }
  | ({ readonly is: "set aside" } & SetAside)
  /**
   * No task was made: with the most it may cost, all that is about this subject would cost more in a
   * day than it may. Asked again on the next day, or with a higher limit, there is one.
   */
  | {
      readonly is: "no money today";
      readonly spent: number;
      readonly most: number;
    };

export interface Open {
  readonly tasks: readonly Task[];
  /** Those that are over, and of which it is not known yet what a run cost. Led, they only ask for that. */
  readonly unpriced: readonly Task[];
  readonly aside: readonly SetAside[];
}

export interface Journal {
  /**
   * The task for this work: a new one, or the one that is there already. When that one is over, there
   * is a further one only if a person asks for it, or if the last one ended because of an update. A
   * person gets one, too, when nobody can read the last one.
   */
  begin(origin: Origin, terms: Omit<Terms, "task">): Promise<Found>;
  /**
   * The tasks that have not ended and that nobody here leads, the oldest first. One that was set aside
   * and has a further one after it stays as it is: at most one is under way for the same work. One of
   * an older commit is there to be ended: that it was stopped is in its journal already.
   */
  open(): Promise<Open>;
}

const TASK = objectOf({ number: WHOLE_NUMBER });
const ATTEMPT = objectOf({ number: WHOLE_NUMBER, attempt: WHOLE_NUMBER });

const isOver = (journal: readonly Entry[]): boolean =>
  journal.some(({ kind }) => kind === "closed");

/** Whether a newer commit is there and nothing has ended the task. */
async function isOutdated(
  database: Database,
  number: number,
  entries: readonly Written[],
): Promise<boolean> {
  const journal = entries.map(({ entry }) => entry);
  if (isOver(journal) || stopIn(journal)) return false;
  return hasNewer(database, number);
}

/** One for a shift: it remembers which tasks are led. */
export function journalOf(shift: Shift): Journal {
  const led = new Set<string>();
  /** Over, and led here until it is known what they cost. */
  const priced = new Set<string>();
  const taskOf = async (
    database: Database,
    number: number,
    { core }: Row,
    entries: readonly Written[],
  ): Promise<Task> => {
    const name = `T${number}`;
    const journal = entries.map(({ entry }) => entry);
    return {
      name,
      entries,
      led: await ledSince(database, number),
      now: { at: await clockOf(database), core },
      write: async (more) => {
        const after = journal.length;
        const tag = await shift.do((own, row) =>
          addEntries(own, { task: number, after, shift: row }, more),
        );
        // Not before it is kept: after a refusal the next entry would leave a gap.
        journal.push(...more);
        if (!isOver(journal)) return tag;
        led.delete(name);
        if (unpricedIn(journal).length > 0) priced.add(name);
        else priced.delete(name);
        return tag;
      },
      leave: () => {
        led.delete(name);
        priced.delete(name);
      },
    };
  };
  const find = async (
    database: Database,
    number: number,
    current: Row,
  ): Promise<Found> => {
    const name = `T${number}`;
    if (led.has(name)) return { is: "led already", name };
    let kept = await readEntries(database, number);
    if (kept.ok && (await isOutdated(database, number, kept.entries))) {
      // Whoever began the newer one could not end it: it was set aside, or the core was gone by then.
      const place = { task: number, after: kept.entries.length };
      const stopped = { by: "a newer task" } as const;
      await addEntries(database, { ...place, shift: current }, [
        { kind: "stopped", stopped },
      ]);
      kept = await readEntries(database, number);
    }
    if (!kept.ok)
      return {
        is: "set aside",
        name,
        line: `${name} is set aside, this release cannot read it: ${kept.problem}`,
      };
    const { entries } = kept;
    const journal = entries.map(({ entry }) => entry);
    if (isOver(journal)) return { is: "over", name, stopped: stopIn(journal) };
    const task = await taskOf(database, number, current, entries);
    return { is: "to lead", task };
  };
  const findUnpriced = async (
    database: Database,
    current: Row,
  ): Promise<readonly Task[]> => {
    const found: Task[] = [];
    for (const number of await withoutPrice(database)) {
      if (priced.has(`T${number}`)) continue;
      const kept = await readEntries(database, number);
      // One that nobody can read counts with all of its money, and is over all the same.
      if (
        kept.ok &&
        unpricedIn(kept.entries.map(({ entry }) => entry)).length > 0
      )
        found.push(await taskOf(database, number, current, kept.entries));
    }
    return found;
  };
  /**
   * Two that lead one task would write the same entries, until they differ and one of them stops what
   * the other one waits for. So it is given out once, and only when what was asked for is kept.
   */
  const giveOut = (found: Found): Found => {
    if (found.is !== "to lead") return found;
    const { name } = found.task;
    if (led.has(name)) return { is: "led already", name };
    led.add(name);
    return found;
  };
  return {
    begin: async (origin, terms) => {
      const { host, repository, subject, version } = origin;
      const same = [host, repository, subject, version];
      const found = await shift.do(
        async (database, current): Promise<Found> => {
          // Looked for first: the round asks for the same work again and again, and a number is used up
          // even by a row that is not added.
          const [there] = await database.ask(
            `select number, attempt from core.tasks
           where host = $1 and repository = $2 and subject = $3 and version = $4
           order by attempt desc limit 1`,
            same,
          );
          let attempt = 1;
          if (there) {
            const last = checked(there, ATTEMPT);
            const task = await find(database, last.number, current);
            const asked = origin.person !== undefined;
            const again =
              task.is === "over"
                ? asked || task.stopped?.by === "an update"
                : task.is === "set aside" && asked;
            if (!again) return task;
            attempt = last.attempt + 1;
          }
          const most = terms.microDollarsADay;
          const spent = await spentToday(database, origin, most);
          if (spent + terms.microDollars > most)
            return { is: "no money today", spent, most };
          const [made] = await database.ask(
            `insert into core.tasks
             (host, repository, subject, version, attempt, micro_dollars)
           values ($1, $2, $3, $4, $5, $6) returning number`,
            [...same, attempt, terms.microDollars],
          );
          const { number } = checked(made, TASK);
          const full = { ...terms, task: `T${number}` };
          await addEntries(
            database,
            { task: number, after: 0, shift: current },
            [{ kind: "begun", terms: full, origin }],
          );
          return find(database, number, current);
        },
      );
      return giveOut(found);
    },
    open: async () => {
      const { all, unpriced } = await shift.do(async (database, current) => {
        const rows = await database.ask(
          `select number from core.tasks where not exists (
             select from core.entries where task = tasks.number and entry ->> 'kind' = 'closed'
           ) and not exists (
             select from core.tasks as later
             where (later.host, later.repository, later.subject, later.version)
               = (tasks.host, tasks.repository, tasks.subject, tasks.version)
               and later.attempt > tasks.attempt
           ) order by number`,
        );
        const found: Found[] = [];
        for (const row of rows)
          found.push(await find(database, checked(row, TASK).number, current));
        return { all: found, unpriced: await findUnpriced(database, current) };
      });
      const found = all.map(giveOut);
      const mine = unpriced.filter(({ name }) => !priced.has(name));
      for (const { name } of mine) priced.add(name);
      return {
        unpriced: mine,
        tasks: found.flatMap((one) => (one.is === "to lead" ? [one.task] : [])),
        aside: found.flatMap((one) =>
          one.is === "set aside" ? [{ name: one.name, line: one.line }] : [],
        ),
      };
    },
  };
}
