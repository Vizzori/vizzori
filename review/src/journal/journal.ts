import type { Entry, Origin, Terms } from "../flow/journal.ts";
import type { Stamp, Written } from "../flow/written.ts";
import { objectOf, WHOLE_NUMBER, type Check } from "../shape/shape.ts";
import type { Database } from "./postgres/database.ts";
import { ENTRY, problemOf } from "./entries.ts";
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

export interface Journal {
  /** The task for this work: a new one, or the one that is there already. */
  begin(origin: Origin, terms: Omit<Terms, "task">): Promise<Task>;
  /** The tasks that have not ended, the oldest first. */
  open(): Promise<readonly Task[]>;
}

const TASK = objectOf({ number: WHOLE_NUMBER });
const TIME: Check<number> = {
  called: "a time",
  holds: (value): value is number =>
    typeof value === "number" && Number.isFinite(value),
};
const NOW = objectOf({ at: TIME });
const KEPT = objectOf({ entry: ENTRY, at: TIME, shift: WHOLE_NUMBER });
/** In milliseconds since 1970. */
const MS = "extract(epoch from %)::double precision * 1000";

export function journalOf(shift: Shift): Journal {
  const taskOf = async (
    database: Database,
    { number, current }: { readonly number: number; readonly current: number },
  ): Promise<Task> => {
    const entries = await entriesOf(database, number);
    const [now] = await database.ask(
      `select ${MS.replace("%", "clock_timestamp()")} as at`,
    );
    let count = entries.length;
    return {
      name: `T${number}`,
      entries,
      now: { at: checked(now, NOW).at, shift: current },
      write: async (more) => {
        const place = { number, after: count };
        await shift.do((own, writing) =>
          add(own, { ...place, shift: writing }, more),
        );
        // Not before it is kept: after a refusal the next entry would leave a gap.
        count += more.length;
      },
    };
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
        if (there)
          return taskOf(database, { ...checked(there, TASK), current });
        const [made] = await database.ask(
          `insert into core.tasks (host, repository, subject, version, attempt)
           values ($1, $2, $3, $4, 1) returning number`,
          same,
        );
        const { number } = checked(made, TASK);
        const full = { ...terms, task: `T${number}` };
        await add(database, { number, after: 0, shift: current }, [
          { kind: "begun", terms: full, origin },
        ]);
        return taskOf(database, { number, current });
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
        for (const row of rows)
          tasks.push(
            await taskOf(database, { ...checked(row, TASK), current }),
          );
        return tasks;
      }),
  };
}

async function entriesOf(
  database: Database,
  task: number,
): Promise<readonly Written[]> {
  const rows = await database.ask(
    `select entry, ${MS.replace("%", "at")} as at, shift from core.entries
     where task = $1 order by number`,
    [task],
  );
  return rows.map((row) => checked(row, KEPT));
}

const NEW = `jsonb_array_elements($3::jsonb) with ordinality as new (entry, place)`;

/** Entries that are there already, because the answer was lost the first time, are left as they are. */
async function add(
  database: Database,
  {
    number,
    after,
    shift,
  }: {
    readonly number: number;
    readonly after: number;
    readonly shift: number;
  },
  entries: readonly Entry[],
): Promise<void> {
  for (const entry of entries)
    if (!ENTRY.holds(entry))
      throw new Error(`not for the journal: ${problemOf(entry)}`);
  if (entries.length === 0) return;
  const values = [number, after, JSON.stringify(entries)];
  await database.ask(
    `insert into core.entries (task, number, entry, shift)
     select $1, $2::integer + place, entry, $4 from ${NEW}
     on conflict (task, number) do nothing`,
    [...values, shift],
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
