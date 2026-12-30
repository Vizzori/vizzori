import { countedIn } from "../flow/engine/money.ts";
import { termsOf } from "../flow/engine/reading.ts";
import type { Entry, Origin } from "../flow/journal.ts";
import type { Span, Written } from "../flow/written.ts";
import {
  objectOf,
  TEXT,
  WHOLE_NUMBER,
  YES_OR_NO,
  type Check,
} from "../shape/shape.ts";
import {
  AMOUNT,
  ENTRY,
  FORM,
  problemInReading,
  problemOf,
  readEntry,
} from "./entries.ts";
import type { Database } from "./postgres/database.ts";
import type { Row } from "./postgres/shift.ts";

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
const LED = objectOf<Span>({ from: TIME, to: TIME });
const ROW = objectOf({
  number: WHOLE_NUMBER,
  form: WHOLE_NUMBER,
  entry: ANYTHING,
  at: TIME,
  core: TEXT,
  tag: TEXT,
});
const TAG = objectOf({ tag: TEXT });
/** In milliseconds since 1970. */
const millisecondsOf = (time: string): string =>
  `extract(epoch from ${time})::double precision * 1000`;

/** By the clock that the times of entries come from. */
export const clockOf = (database: Database): Promise<number> =>
  timeOf(database, "clock_timestamp()");

async function timeOf(database: Database, time: string): Promise<number> {
  const [row] = await database.ask(`select ${millisecondsOf(time)} as at`);
  return checked(row, NOW).at;
}

/** When each core led since this task began. One that lost its connection for a while led all the time. */
export async function ledSince(
  database: Database,
  task: number,
): Promise<readonly Span[]> {
  const rows = await database.ask(
    `select ${millisecondsOf("min(at)")} as from, ${millisecondsOf("max(seen)")} as to
     from core.shifts
     where number >= (select min(shift) from core.entries where task = $1)
     group by core order by min(number)`,
    [task],
  );
  return rows.map((row) => checked(row, LED));
}

/** One task that cannot be read is no reason to stop the others, so it is an answer and no error. */
export async function readEntries(
  database: Database,
  task: number,
): Promise<Kept> {
  const rows = await database.ask(
    `select entries.number, form, entry, ${millisecondsOf("entries.at")} as at, core, tag
     from core.entries join core.shifts on shifts.number = shift
     where task = $1 order by entries.number`,
    [task],
  );
  const entries: Written[] = [];
  for (const [at, row] of rows.entries()) {
    const { number, form, entry: given, ...stamp } = checked(row, ROW);
    const not = (problem: string): Kept => ({
      ok: false,
      problem: `entry ${number}: ${problem}`,
    });
    if (number !== at + 1) return not(`entry ${at + 1} is not there`);
    if (form > FORM)
      return not(`it has form ${form}, and this release reads up to ${FORM}`);
    const entry = readEntry(given);
    if (entry === undefined) return not(problemInReading(given));
    entries.push({ entry, ...stamp });
  }
  return entries[0]?.entry.kind === "begun"
    ? { ok: true, entries }
    : { ok: false, problem: "it does not say how it began" };
}

/**
 * Whether the same subject got a commit after this task that it did not have before. A further task for
 * a commit that was there already is none: a person may ask for an older one again.
 */
export async function hasNewer(
  database: Database,
  task: number,
): Promise<boolean> {
  const rows = await database.ask(
    `select newer.number from core.tasks as newer join core.tasks as own
       on (newer.host, newer.repository, newer.subject) = (own.host, own.repository, own.subject)
     where own.number = $1 and newer.number > own.number
       and newer.version <> own.version and newer.attempt = 1 limit 1`,
    [task],
  );
  return rows.length > 0;
}

/**
 * The tasks that are over and in which a run ended without a price, whatever it ended for, and nobody has
 * said since what it cost. The engine has the last word on whether it is still asked for.
 */
export async function withoutPrice(
  database: Database,
): Promise<readonly number[]> {
  const rows = await database.ask(
    `select distinct task as number from core.entries as ended
     where entry ->> 'kind' = 'ended' and not (entry -> 'outcome' ? 'microDollars')
       and exists (
         select from core.entries where task = ended.task and entry ->> 'kind' = 'closed'
       ) and not exists (
         select from core.entries as priced
         where task = ended.task and entry ->> 'kind' = 'priced'
           and priced.entry -> 'run' = ended.entry -> 'run'
       ) order by task`,
  );
  return rows.map((row) => checked(row, TASK).number);
}
const TASK = objectOf({ number: WHOLE_NUMBER });

/** Until the settings name a time zone. */
const MIDNIGHT = "date_trunc('day', clock_timestamp(), 'UTC')";
const MONEY = objectOf({
  number: WHOLE_NUMBER,
  most: ANYTHING,
  today: YES_OR_NO,
});

/** In a task that an older release began, its money stands only in its first entry. */
const MOST = `coalesce(micro_dollars::double precision, (
  select case jsonb_typeof(entry #> '{terms,microDollars}')
    when 'number' then (entry #>> '{terms,microDollars}')::double precision end
  from core.entries where task = tasks.number and entries.number = 1
))`;

/**
 * What all tasks about this subject cost since midnight, whatever the state they were about. One that
 * goes on may still cost all of its money, also when nothing of it happened yet today. So may one that
 * cannot be read, but only on a day on which somebody led it. When nobody knows how much that is, it is
 * all that may be spent in a day.
 */
export async function spentToday(
  database: Database,
  { host, repository, subject }: Origin,
  aDay: number,
): Promise<number> {
  const rows = await database.ask(
    `select number, most, today from (
       select number, ${MOST} as most, exists (
         select from core.entries where task = tasks.number and at >= ${MIDNIGHT}
       ) as today
       from core.tasks where host = $1 and repository = $2 and subject = $3
     ) as own
     where today or not exists (
       select from core.entries where task = own.number and entry ->> 'kind' = 'closed'
     )`,
    [host, repository, subject],
  );
  const since = await timeOf(database, MIDNIGHT);
  let spent = 0;
  for (const row of rows) {
    const { number, most, today } = checked(row, MONEY);
    const kept = await readEntries(database, number);
    if (!kept.ok) {
      const own = AMOUNT.holds(most) ? most : aDay;
      spent += today ? own : 0;
      continue;
    }
    const all = kept.entries.map(({ entry }) => entry);
    const inTheDay = kept.entries
      .filter(({ entry, at }) => entry.kind !== "planned" || at >= since)
      .map(({ entry }) => entry);
    spent += countedIn(inTheDay);
    const goesOn = !all.some(
      ({ kind }) => kind === "closed" || kind === "stopped",
    );
    if (goesOn)
      spent += Math.max(0, termsOf(all).microDollars - countedIn(all));
  }
  return spent;
}

const NEW = `jsonb_array_elements($3::jsonb) with ordinality as new (entry, place)`;

export interface Place {
  readonly task: number;
  /** So many entries are there already. */
  readonly after: number;
  readonly shift: Row;
}

/**
 * Entries that are there already, because the answer was lost the first time, are left as they are.
 * So the tag is the one they are kept with, and may be of an earlier connection.
 */
export async function addEntries(
  database: Database,
  { task, after, shift }: Place,
  entries: readonly Entry[],
): Promise<string> {
  for (const entry of entries)
    if (!ENTRY.holds(entry))
      throw new Error(`not for the journal: ${problemOf(entry)}`);
  if (entries.length === 0) return shift.tag;
  const there = await database.ask(
    `select number from core.entries where task = $1 and number <= $2`,
    [task, after],
  );
  // A backup was put back, and it is older than what this core remembers.
  if (there.length !== after)
    throw new Error(`the journal of T${task} has lost entries`);
  const values = [task, after, JSON.stringify(entries)];
  await database.ask(
    `insert into core.entries (task, number, entry, form, shift)
     select $1, $2::integer + place, entry, $4, $5 from ${NEW}
     on conflict (task, number) do nothing`,
    [...values, FORM, shift.number],
  );
  const same = await database.ask(
    `select tag from core.entries as old
     join core.shifts on shifts.number = old.shift
     join ${NEW} on old.number = $2::integer + place and old.entry = new.entry
     where old.task = $1`,
    values,
  );
  if (same.length !== entries.length)
    throw new Error(`the journal of T${task} goes on in another way`);
  return checked(same[0], TAG).tag;
}

export function checked<T>(row: unknown, check: Check<T>): T {
  if (!check.holds(row))
    throw new Error(`the journal holds something that is not ${check.called}`);
  return row;
}
