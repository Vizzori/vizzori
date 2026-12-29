import { setTimeout as wait } from "node:timers/promises";
import { Client, DatabaseError } from "pg";
import type { Key } from "../access/access.ts";

/** Postgres did not answer, or broke off. What it was asked for may be done all the same. */
export class NoAnswer extends Error {}

/** One connection to Postgres. Once it gave no answer, it gives none any more. */
export interface Database {
  ask(sql: string, values?: readonly unknown[]): Promise<readonly unknown[]>;
  /** Several commands at once, without an answer. */
  run(script: string): Promise<void>;
  /** All that is asked for in it is done, or nothing. */
  whole<T>(work: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const CONNECT_MS = 5_000;
const ANSWER_MS = 10_000;
const CLOSE_MS = 1_000;

/**
 * Postgres is at work, but not for us now: the connection broke, it has no room, or it is going down
 * or coming up. Every other refusal stays the same however often it is asked for.
 */
const PASSES = /^(?:08|53|57)/;

export async function connect(address: Key): Promise<Database> {
  // The client would name the whole address in its error, and the password with it.
  if (URL.parse(address.reveal()) === null)
    throw new Error("the address of the database cannot be read");
  const client = new Client({
    connectionString: address.reveal(),
    application_name: "vizzori",
    connectionTimeoutMillis: CONNECT_MS,
    query_timeout: ANSWER_MS,
    statement_timeout: ANSWER_MS,
    keepAlive: true,
  });
  // A connection that breaks while nobody asks is found by the next one who does.
  client.on("error", () => {});
  const answered = async <T>(answer: Promise<T>): Promise<T> => {
    try {
      return await answer;
    } catch (error) {
      if (error instanceof DatabaseError && !PASSES.test(error.code ?? ""))
        throw error;
      throw new NoAnswer("the database does not answer", { cause: error });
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
    // When our computer is gone without a word, Postgres has to notice, or no other core can begin.
    await run(
      "set tcp_keepalives_idle = 30; set tcp_keepalives_interval = 10; set tcp_keepalives_count = 3",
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
    whole: async (work) => {
      await run("begin");
      try {
        const done = await work();
        await run("commit");
        return done;
      } catch (error) {
        // Without an answer Postgres takes it back by itself.
        await run("rollback").catch(() => {});
        throw error;
      }
    },
    close,
  };
}
