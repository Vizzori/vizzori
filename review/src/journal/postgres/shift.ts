import { setTimeout as wait } from "node:timers/promises";
import type { Key } from "../../access/access.ts";
import { objectOf, WHOLE_NUMBER } from "../../shape/shape.ts";
import {
  connect,
  NoAnswer,
  NotNow,
  ONLY_READS,
  type Database,
} from "./database.ts";
import { mustBeOurs } from "./session.ts";

/** Another core has led since. What this one remembers of its tasks is old, so it has to begin anew. */
export class Replaced extends Error {}

/** The time in which one core leads. Nobody else writes into the journal as long as it lasts. */
export interface Shift {
  /**
   * Done as a whole, once the database answers, and one after another. When an answer was lost it is
   * asked for again, so doing it twice must be the same as once.
   */
  do<T>(work: (database: Database, shift: number) => Promise<T>): Promise<T>;
  /** Is aborted once this core knows that another one leads, with `Replaced` as the reason. */
  readonly leads: AbortSignal;
  end(): Promise<void>;
}

export interface Place {
  readonly address: Key;
  /** Between two tries, while there is something to wait for. */
  readonly pauseMs: number;
  /** Ends every wait. */
  readonly signal: AbortSignal;
  /**
   * Hears each time that nothing can go on, and what it waits for. For the database also the code of
   * the reason, when there is one.
   */
  readonly hear: (
    waitsFor: "the database" | "another core",
    code?: string,
  ) => void;
}

/** Any number of ours. The core that leads holds it, and loses it together with its connection. */
const LEADS = 7_301_002;

/**
 * Every write holds it together with the others until it is kept, and a core that begins to lead holds
 * it alone. So a write is either there before the next core reads the journal, or it is refused.
 */
const WRITES = 7_301_003;

/**
 * So often a server that only reads is asked again. After that another one may have taken over, and
 * the right to lead that the old one gave is worth nothing there.
 */
const READS_AT_MOST = 5;

const NUMBERED = objectOf({ number: WHOLE_NUMBER });

/** Waits until no other core leads. Behind a pooler that shares connections it refuses at once. */
export async function beginShift(place: Place): Promise<Shift> {
  let { database, number } = await takeOver(place, undefined);
  let before: Promise<unknown> = Promise.resolve();
  const leads = new AbortController();
  let ending = false;

  const untilDone = async <T>(
    work: (database: Database, shift: number) => Promise<T>,
  ): Promise<T> => {
    for (let onlyRead = 0; ;) {
      try {
        return await database.whole(async () => {
          // Looked at in the same transaction: something between us and Postgres may have lost the
          // right to lead without a word, and then this core does not know that another one leads.
          await database.ask("select pg_advisory_xact_lock_shared($1)", [
            WRITES,
          ]);
          await stillNewest(database, number);
          return work(database, number);
        });
      } catch (error) {
        if (!(error instanceof NoAnswer)) throw error;
        place.hear("the database", error.code);
        if (error.code === ONLY_READS) onlyRead += 1;
        // The right to lead goes with the connection, so one that still works is kept. Otherwise a
        // core that waits would get every task because a disk was full for a moment.
        if (!(error instanceof NotNow) || onlyRead === READS_AT_MOST) {
          onlyRead = 0;
          await database.close();
          ({ database, number } = await takeOver(place, number));
        }
        await wait(place.pauseMs, undefined, { signal: place.signal });
      }
    }
  };

  const inTurn = <T>(
    work: (database: Database, shift: number) => Promise<T>,
  ): Promise<T> => {
    const done = before.then(() => untilDone(work));
    // Whoever asked for it hears that it failed. The next one goes on all the same.
    before = done.catch((error: unknown) => {
      if (error instanceof Replaced) leads.abort(error);
    });
    return done;
  };

  /**
   * The right to lead goes with the connection. A core whose agents work for minutes writes nothing
   * all the while, so it asks at once whether another one took over.
   */
  const watch = (watched: Database): void => {
    void watched.gone.then(() => {
      if (ending || leads.signal.aborted) return;
      // What went wrong is heard through `leads`, or by the next one who writes.
      inTurn(async () => {}).then(
        () => watch(database),
        () => {},
      );
    });
  };
  watch(database);

  return {
    do: inTurn,
    leads: leads.signal,
    end: async () => {
      ending = true;
      await before;
      await database.close();
    },
  };
}

interface Held {
  readonly database: Database;
  readonly number: number;
}

/** Begins a shift, or goes on with the one of this number when nobody led in between. */
async function takeOver(
  { address, pauseMs, signal, hear }: Place,
  number: number | undefined,
): Promise<Held> {
  for (;;) {
    signal.throwIfAborted();
    let database: Database | undefined;
    try {
      database = await connect(address);
      if (number === undefined)
        await mustBeOurs(database, () => connect(address));
      for (;;) {
        // Before each wait: the other core may lead for days, and this one's agents go on spending.
        await stillNewest(database, number);
        if (await holdsNow(database)) break;
        hear("another core");
        await wait(pauseMs, undefined, { signal });
      }
      // And after it: another core may have come and gone in between.
      await stillNewest(database, number);
      return { database, number: number ?? (await newNumber(database)) };
    } catch (error) {
      await database?.close();
      if (!(error instanceof NoAnswer)) throw error;
      hear("the database", error.code);
      await wait(pauseMs, undefined, { signal });
    }
  }
}

/** The number only grows, so it can be read without the right to lead. */
async function stillNewest(
  database: Database,
  number: number | undefined,
): Promise<void> {
  if (number !== undefined && (await newestNumber(database)) !== number)
    throw new Replaced("another core has led since");
}

async function holdsNow(database: Database): Promise<boolean> {
  const rows = await database.ask(
    "select 1 as number where pg_try_advisory_lock($1)",
    [LEADS],
  );
  return rows.length > 0;
}

const newNumber = (database: Database): Promise<number> =>
  database.whole(async () => {
    await database.ask("select pg_advisory_xact_lock($1)", [WRITES]);
    return numberIn(
      await database.ask(
        "insert into core.shifts default values returning number",
      ),
    );
  });

const newestNumber = async (database: Database): Promise<number> =>
  numberIn(await database.ask("select max(number) as number from core.shifts"));

function numberIn([row]: readonly unknown[]): number {
  if (!NUMBERED.holds(row)) throw new Error("the shift has no number");
  return row.number;
}
