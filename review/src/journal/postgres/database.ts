import { setTimeout as wait } from "node:timers/promises";
import { Client, DatabaseError } from "pg";
import type { Key } from "../../access/access.ts";

/** Postgres did not answer, or broke off. What it was asked for may be done all the same. */
export class NoAnswer extends Error {
  /** Of Postgres or of the network, such as 53100 or ECONNREFUSED. Never an address. */
  readonly code: string | undefined;

  constructor(cause: unknown) {
    super("the database does not answer", { cause });
    this.code = codeOf(cause);
  }
}

/** Postgres answered: not now. The connection is whole, and what it holds it goes on holding. */
export class NotNow extends NoAnswer {}

/** The text of such an error may name the address, so only a code gets out. */
function codeOf(error: unknown): string | undefined {
  if (!(error instanceof Error) || !("code" in error)) return undefined;
  const { code } = error;
  return typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code)
    ? code
    : undefined;
}

/** One connection to Postgres. Once it gave no answer, it gives none any more. */
export interface Database {
  ask(sql: string, values?: readonly unknown[]): Promise<readonly unknown[]>;
  /** Several commands at once, without an answer. */
  run(script: string): Promise<void>;
  /** All that is asked for in it is done, or nothing. */
  whole<T>(work: () => Promise<T>): Promise<T>;
  /** Comes once the connection is gone, whoever ended it. */
  readonly gone: Promise<void>;
  close(): Promise<void>;
}

const CONNECT_MS = 5_000;
const ANSWER_MS = 10_000;
/** Postgres gives up first and says so. Silence for longer than this is a broken connection. */
const SILENCE_MS = 12_000;
const CLOSE_MS = 1_000;

/**
 * Postgres is at work, but not for us now: the connection broke, it has no room, it is going down or
 * coming up, or it only reads because another server is taking over. A statement that waited too long
 * (57014) is among them: ours are short, so somebody holds a lock or the disk stands still. Every
 * other refusal stays the same however often it is asked for.
 */
const PASSES = /^(?:08|53|57|25006$)/;
/** Those of them after which the connection still works. The others end it. */
const STAYS = /^(?:53|57014$|25006$)/;
/** Postgres only reads. */
export const ONLY_READS = "25006";

export async function connect(address: Key): Promise<Database> {
  // The client would name the whole address in its error, and the password with it.
  if (URL.parse(address.reveal()) === null)
    throw new Error("the address of the database cannot be read");
  const client = new Client({
    connectionString: address.reveal(),
    application_name: "vizzori",
    connectionTimeoutMillis: CONNECT_MS,
    query_timeout: SILENCE_MS,
    keepAlive: true,
  });
  const { promise: gone, resolve: isGone } = Promise.withResolvers<void>();
  client.on("error", () => isGone());
  client.on("end", () => isGone());
  const answered = async <T>(answer: Promise<T>): Promise<T> => {
    try {
      return await answer;
    } catch (error) {
      if (!(error instanceof DatabaseError)) throw new NoAnswer(error);
      const { code = "" } = error;
      if (STAYS.test(code)) throw new NotNow(error);
      throw PASSES.test(code) ? new NoAnswer(error) : error;
    }
  };
  const run = async (script: string): Promise<void> => {
    await answered(client.query(script));
  };
  const close = async (): Promise<void> => {
    await Promise.race([
      // It may be broken already. Then there is nothing to close.
      client.end().catch(() => {}),
      wait(CLOSE_MS, undefined, { ref: false }),
    ]);
  };
  try {
    await answered(client.connect());
    // Said now and not while connecting: a pooler refuses what it does not know there. When our
    // computer is gone without a word, Postgres has to notice, or no other core can begin.
    await run(
      `set statement_timeout = ${ANSWER_MS}; set tcp_keepalives_idle = 30; set tcp_keepalives_interval = 10; set tcp_keepalives_count = 3`,
    );
  } catch (error) {
    await close();
    throw error;
  }
  return {
    ask: async (sql, values = []) => {
      const { rows } = await answered(client.query(sql, [...values]));
      return rows;
    },
    run,
    gone,
    whole: async (work) => {
      await run("begin");
      try {
        const done = await work();
        await run("commit");
        return done;
      } catch (error) {
        try {
          await run("rollback");
        } catch (left) {
          // Without a connection Postgres takes it back by itself. One that is still in the middle of
          // it must not be used again.
          if (error instanceof NotNow) throw new NoAnswer(left);
        }
        throw error;
      }
    },
    close,
  };
}
