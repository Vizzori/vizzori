import type { Entry } from "../flow/journal.ts";
import type { Written } from "../flow/written.ts";
import { objectOf, WHOLE_NUMBER, type Check } from "../shape/shape.ts";
import { ENTRY, FORM, problemOf, READABLE } from "./entries.ts";
import type { Database } from "./postgres/database.ts";

/** The entries of one task, or what this release cannot read in them. */
export type Kept =
  | { readonly ok: true; readonly entries: readonly Written[] }
  | { readonly ok: false; readonly problem: string };

const TIME: Check<number> = {
  called: "a time",
  holds: (value): value is number =>
    typeof value === "number" && Number.isFinite(value),
};
const ANYTHING: Check<unknown> = {
  called: "anything",
  holds: (value): value is unknown => value !== undefined,
};
const NOW = objectOf({ at: TIME });
const ROW = objectOf({
  number: WHOLE_NUMBER,
  form: WHOLE_NUMBER,
  entry: ANYTHING,
  at: TIME,
  shift: WHOLE_NUMBER,
});
/** In milliseconds since 1970. */
const millisecondsOf = (time: string): string =>
  `extract(epoch from ${time})::double precision * 1000`;

/** By the clock that the times of entries come from. */
export async function clockOf(database: Database): Promise<number> {
  const [row] = await database.ask(
    `select ${millisecondsOf("clock_timestamp()")} as at`,
  );
  return checked(row, NOW).at;
}

/** One task that cannot be read is no reason to stop the others, so it is an answer and no error. */
export async function readEntries(
  database: Database,
  task: number,
): Promise<Kept> {
  const rows = await database.ask(
    `select number, form, entry, ${millisecondsOf("at")} as at, shift
     from core.entries where task = $1 order by number`,
    [task],
  );
  const entries: Written[] = [];
  for (const [at, row] of rows.entries()) {
    const { number, form, entry, ...stamp } = checked(row, ROW);
    const problem =
      number === at + 1
        ? whyUnreadable(form, entry)
        : `entry ${at + 1} is not there`;
    if (problem !== undefined || !READABLE.holds(entry))
      return { ok: false, problem: `entry ${number}: ${problem}` };
    entries.push({ entry, ...stamp });
  }
  return entries[0]?.entry.kind === "begun"
    ? { ok: true, entries }
    : { ok: false, problem: "it does not say how it began" };
}

function whyUnreadable(form: number, entry: unknown): string | undefined {
  if (form > FORM)
    return `it has form ${form}, and this release reads up to ${FORM}`;
  return READABLE.holds(entry) ? undefined : problemOf(entry, READABLE);
}

const NEW = `jsonb_array_elements($3::jsonb) with ordinality as new (entry, place)`;

export interface Place {
  readonly task: number;
  /** So many entries are there already. */
  readonly after: number;
  readonly shift: number;
}

/** Entries that are there already, because the answer was lost the first time, are left as they are. */
export async function addEntries(
  database: Database,
  { task, after, shift }: Place,
  entries: readonly Entry[],
): Promise<void> {
  for (const entry of entries)
    if (!ENTRY.holds(entry))
      throw new Error(`not for the journal: ${problemOf(entry)}`);
  if (entries.length === 0) return;
  const values = [task, after, JSON.stringify(entries)];
  await database.ask(
    `insert into core.entries (task, number, entry, form, shift)
     select $1, $2::integer + place, entry, $4, $5 from ${NEW}
     on conflict (task, number) do nothing`,
    [...values, FORM, shift],
  );
  const same = await database.ask(
    `select old.number from core.entries as old
     join ${NEW} on old.number = $2::integer + place and old.entry = new.entry
     where old.task = $1`,
    values,
  );
  if (same.length !== entries.length)
    throw new Error(`the journal of T${task} goes on in another way`);
}

export function checked<T>(row: unknown, check: Check<T>): T {
  if (!check.holds(row))
    throw new Error(`the journal holds something that is not ${check.called}`);
  return row;
}
