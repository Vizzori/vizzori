import type { Entry, Origin, Terms } from "../flow/journal.ts";
import type { Stamp, Written } from "../flow/written.ts";
import { objectOf, WHOLE_NUMBER } from "../shape/shape.ts";
import { addEntries, checked, clockOf, readEntries } from "./kept.ts";
import type { Database } from "./postgres/database.ts";
import type { Shift } from "./postgres/shift.ts";

/** One task as it is kept, for the one who leads it. */
export interface Task {
  /** `T42` */
  readonly name: string;
  /** As they were when the task was opened. */
  readonly entries: readonly Written[];
  /** When they were read, by the same clock as their own times, and in which shift. */
  readonly now: Stamp;
  /** Adds to its journal, and waits as long as the database does not answer. */
  write(entries: readonly Entry[]): Promise<void>;
}

/** A task whose journal this release cannot read. Nobody leads it until a release comes that can. */
export interface SetAside {
  readonly name: string;
  /** One line for whoever runs the service. */
  readonly line: string;
}

export type Found =
  | ({ readonly is: "to lead" } & { readonly task: Task })
  | ({ readonly is: "set aside" } & SetAside);

export interface Open {
  readonly tasks: readonly Task[];
  readonly aside: readonly SetAside[];
}

export interface Journal {
  /** The task for this work: a new one, or the one that is there already. */
  begin(origin: Origin, terms: Omit<Terms, "task">): Promise<Found>;
  /** The tasks that have not ended, the oldest first. */
  open(): Promise<Open>;
}

const TASK = objectOf({ number: WHOLE_NUMBER });

export function journalOf(shift: Shift): Journal {
  const find = async (
    database: Database,
    number: number,
    current: number,
  ): Promise<Found> => {
    const kept = await readEntries(database, number);
    const name = `T${number}`;
    if (!kept.ok)
      return {
        is: "set aside",
        name,
        line: `${name} is set aside, this release cannot read it: ${kept.problem}`,
      };
    const { entries } = kept;
    let count = entries.length;
    const task: Task = {
      name,
      entries,
      now: { at: await clockOf(database), shift: current },
      write: async (more) => {
        await shift.do((own, writing) =>
          addEntries(own, { task: number, after: count, shift: writing }, more),
        );
        // Not before it is kept: after a refusal the next entry would leave a gap.
        count += more.length;
      },
    };
    return { is: "to lead", task };
  };
  return {
    begin: (origin, terms) => {
      const { host, repository, subject, version } = origin;
      const same = [host, repository, subject, version];
      return shift.do(async (database, current) => {
        // Looked for first: the round asks for the same work again and again, and a number is used up
        // even by a row that is not added.
        const [there] = await database.ask(
          `select number from core.tasks
           where host = $1 and repository = $2 and subject = $3 and version = $4`,
          same,
        );
        if (there) return find(database, checked(there, TASK).number, current);
        const [made] = await database.ask(
          `insert into core.tasks (host, repository, subject, version, attempt)
           values ($1, $2, $3, $4, 1) returning number`,
          same,
        );
        const { number } = checked(made, TASK);
        const full = { ...terms, task: `T${number}` };
        await addEntries(database, { task: number, after: 0, shift: current }, [
          { kind: "begun", terms: full, origin },
        ]);
        return find(database, number, current);
      });
    },
    open: () =>
      shift.do(async (database, current) => {
        const rows = await database.ask(
          `select number from core.tasks where not exists (
             select from core.entries where task = tasks.number and entry ->> 'kind' = 'closed'
           ) order by number`,
        );
        const tasks: Task[] = [];
        const aside: SetAside[] = [];
        for (const row of rows) {
          const { number } = checked(row, TASK);
          const found = await find(database, number, current);
          if (found.is === "to lead") tasks.push(found.task);
          else aside.push({ name: found.name, line: found.line });
        }
        return { tasks, aside };
      }),
  };
}
