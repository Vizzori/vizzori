import type { Entry, Terms } from "../flow/journal.ts";
import { objectOf, WHOLE_NUMBER, type Check } from "../shape/shape.ts";
import type { Database } from "./postgres/database.ts";
import { ENTRY, problemOf } from "./entries.ts";
import type { Shift } from "./postgres/shift.ts";

/** One task as it is kept, for the one who leads it. */
export interface Task {
  /** `T42` */
  readonly name: string;
  /** As they were when the task was opened. */
  readonly entries: readonly Entry[];
  /** Adds to its journal, and waits as long as the database does not answer. */
  write(entries: readonly Entry[]): Promise<void>;
}

export interface Journal {
  /**
   * The task for this work: a new one, or the one that is there already. `work` says what is worked on,
   * such as a pull request at a commit. It is kept for good, so there is no name of a file in it.
   */
  begin(work: string, terms: Omit<Terms, "task">): Promise<Task>;
  /** The tasks that have not ended, the oldest first. */
  open(): Promise<readonly Task[]>;
}

const TASK = objectOf({ number: WHOLE_NUMBER });
const KEPT = objectOf({ entry: ENTRY });

export function journalOf(shift: Shift): Journal {
  const taskOf = async (database: Database, number: number): Promise<Task> => {
    const entries = await entriesOf(database, number);
    let count = entries.length;
    return {
      name: `T${number}`,
      entries,
      write: async (more) => {
        const place = { number, after: count };
        count += more.length;
        await shift.do((now) => add(now, place, more));
      },
    };
  };
  return {
    begin: (work, terms) =>
      shift.do(async (database) => {
        // Looked for first: the round asks for the same work again and again, and a number is used up
        // even by a row that is not added.
        const [there] = await database.ask(
          "select number from core.tasks where work = $1",
          [work],
        );
        if (there) return taskOf(database, checked(there, TASK).number);
        const [made] = await database.ask(
          "insert into core.tasks (work) values ($1) returning number",
          [work],
        );
        const { number } = checked(made, TASK);
        await add(database, { number, after: 0 }, [
          { kind: "begun", terms: { ...terms, task: `T${number}` } },
        ]);
        return taskOf(database, number);
      }),
    open: () =>
      shift.do(async (database) => {
        const rows = await database.ask(
          `select number from core.tasks where not exists (
             select from core.entries where task = tasks.number and entry ->> 'kind' = 'closed'
           ) order by number`,
        );
        const tasks: Task[] = [];
        for (const row of rows)
          tasks.push(await taskOf(database, checked(row, TASK).number));
        return tasks;
      }),
  };
}

async function entriesOf(
  database: Database,
  task: number,
): Promise<readonly Entry[]> {
  const rows = await database.ask(
    "select entry from core.entries where task = $1 order by number",
    [task],
  );
  return rows.map((row) => checked(row, KEPT).entry);
}

const NEW = `jsonb_array_elements($3::jsonb) with ordinality as new (entry, place)`;

/** Entries that are there already, because the answer was lost the first time, are left as they are. */
async function add(
  database: Database,
  { number, after }: { readonly number: number; readonly after: number },
  entries: readonly Entry[],
): Promise<void> {
  for (const entry of entries)
    if (!ENTRY.holds(entry))
      throw new Error(`not for the journal: ${problemOf(entry)}`);
  if (entries.length === 0) return;
  const values = [number, after, JSON.stringify(entries)];
  await database.ask(
    `insert into core.entries (task, number, entry)
     select $1, $2::integer + place, entry from ${NEW}
     on conflict (task, number) do nothing`,
    values,
  );
  const same = await database.ask(
    `select old.number from core.entries as old
     join ${NEW} on old.number = $2::integer + place and old.entry = new.entry
     where old.task = $1`,
    values,
  );
  if (same.length !== entries.length)
    throw new Error(`the journal of T${number} goes on in another way`);
}

function checked<T>(row: unknown, check: Check<T>): T {
  if (!check.holds(row))
    throw new Error(`the journal holds something that is not ${check.called}`);
  return row;
}
