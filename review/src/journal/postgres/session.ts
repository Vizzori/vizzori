import { objectOf, WHOLE_NUMBER } from "../../shape/shape.ts";
import type { Database } from "./database.ts";

/**
 * Something between us and Postgres, a pooler, gives each transaction whatever connection is free. The
 * right to lead belongs to one connection, so behind it nobody can hold that right.
 */
export class NoSession extends Error {}

/** Of the process at Postgres that answered. It stays the same as long as the connection does. */
const SERVED = objectOf({ number: WHOLE_NUMBER });

const PROBES = 3;

/**
 * Refuses a connection that is not ours alone. While we rest, others hold transactions open: a pooler
 * gives them the connection we just used, and then theirs is ours, or ours is another one afterwards.
 * Behind a connection of our own, and behind a pooler that keeps one for as long as we stay, neither
 * can happen.
 */
export async function mustBeOurs(
  database: Database,
  another: () => Promise<Database>,
): Promise<void> {
  const others: Database[] = [];
  try {
    for (let probe = 0; probe < PROBES; probe++) others.push(await another());
    const own = await servedBy(database);
    // One that takes turns shows itself at once, and one that gives the last again only under others.
    const again = await servedBy(database);
    await heldBy(others, async (theirs) => {
      const now = await servedBy(database);
      if (again !== own || now !== own || theirs.includes(own))
        throw new NoSession(
          "the address of the database leads to a pooler that shares connections between transactions, and the core needs one of its own: give the address of Postgres itself, or let the pooler keep a connection for a whole session",
        );
    });
  } finally {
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
