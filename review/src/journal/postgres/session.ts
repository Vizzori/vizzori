import { setTimeout as wait } from "node:timers/promises";
import { objectOf, WHOLE_NUMBER } from "../../shape/shape.ts";
import { NoAnswer, type Database } from "./database.ts";

/**
 * Something between us and Postgres, a pooler, gives each transaction whatever connection is free. The
 * right to lead belongs to one connection, so behind it nobody can hold that right.
 */
export class NoSession extends Error {}

/** Of the process at Postgres that answered. It stays the same as long as the connection does. */
const SERVED = objectOf({ number: WHOLE_NUMBER });

const PROBES = 3;
/** So long all of them have to answer. Each asks for nothing but its own number. */
const ANSWERS_MS = 10_000;
/** Once can be a computer that is busy, or a network that broke for a moment. */
const LOOKS = 2;

const NEEDS =
  "the core needs one of its own: give the address of Postgres itself, or let the pooler keep a connection for a whole session";

/**
 * Refuses a connection that is not ours alone, and says so within a bounded time. A pooler with too few
 * connections lets the others wait, and one that gives a connection for a statement alone begins no
 * transaction. Both look as if Postgres did not answer, but it does as soon as only one asks.
 */
export async function mustBeOurs(
  database: Database,
  another: () => Promise<Database>,
): Promise<void> {
  for (let looked = 1; ; looked++) {
    try {
      await look(database, another);
      return;
    } catch (error) {
      if (!(error instanceof NoAnswer) || !mayBeAPooler(error)) throw error;
      // When Postgres is away this fails, too, and is waited for like anywhere else.
      const alone = await another();
      try {
        await servedBy(alone);
      } finally {
        await alone.close();
      }
      if (looked === LOOKS)
        throw new NoSession(
          `the address of the database leads to a pooler that has fewer than ${PROBES + 1} connections for us or allows no transactions, and ${NEEDS}`,
        );
    }
  }
}

/** Silence, a connection that broke, or the code with which PgBouncer refuses. Not "no room" of Postgres. */
const mayBeAPooler = ({ code }: NoAnswer): boolean =>
  code === undefined || code.startsWith("08");

/**
 * Looks whether a connection is ours alone. While we rest, others hold transactions open: a pooler
 * gives them the connection we just used, and then theirs is ours, or ours is another one afterwards.
 * Behind a connection of our own, and behind a pooler that keeps one for as long as we stay, neither
 * can happen.
 */
async function look(
  database: Database,
  another: () => Promise<Database>,
): Promise<void> {
  const others: Database[] = [];
  const over = new AbortController();
  const compare = async (): Promise<void> => {
    for (let probe = 0; probe < PROBES; probe++) {
      const other = await another();
      others.push(other);
      // It came too late, and nobody else would close it.
      if (over.signal.aborted) return other.close();
    }
    const own = await servedBy(database);
    // One that takes turns shows itself at once, and one that gives the last again only under others.
    const again = await servedBy(database);
    await heldBy(others, async (theirs) => {
      const now = await servedBy(database);
      if (again !== own || now !== own || theirs.includes(own))
        throw new NoSession(
          `the address of the database leads to a pooler that shares connections between transactions, and ${NEEDS}`,
        );
    });
  };
  const tooLong = async (): Promise<never> => {
    await wait(ANSWERS_MS, undefined, { signal: over.signal });
    throw new NoAnswer(undefined);
  };
  try {
    await Promise.race([compare(), tooLong()]);
  } finally {
    over.abort();
    await Promise.all(others.map((other) => other.close()));
  }
}

/** Does something while each of them is in the middle of a transaction. */
function heldBy(
  [first, ...others]: readonly Database[],
  work: (served: readonly number[]) => Promise<void>,
  served: readonly number[] = [],
): Promise<void> {
  if (first === undefined) return work(served);
  return first.whole(async () =>
    heldBy(others, work, [...served, await servedBy(first)]),
  );
}

async function servedBy(database: Database): Promise<number> {
  const [row] = await database.ask("select pg_backend_pid() as number");
  if (!SERVED.holds(row)) throw new Error("Postgres does not say who it is");
  return row.number;
}
