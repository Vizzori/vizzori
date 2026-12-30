import { randomUUID } from "node:crypto";
import pg from "pg";
import { onTestFinished } from "vitest";
import { Key } from "../../src/access/access.ts";
import { connect, type Database } from "../../src/journal/postgres/database.ts";
import {
  applyTables,
  readTableFiles,
  type TableFile,
} from "../../src/journal/tables.ts";

const SERVER = process.env["VIZZORI_TEST_DATABASE_URL"];

if (SERVER === undefined && process.env["CI"] !== undefined)
  throw new Error("VIZZORI_TEST_DATABASE_URL must name a Postgres for tests");

/** On a laptop without a Postgres these are skipped, and the report says so. CI has one. */
export const NO_POSTGRES = SERVER === undefined;

export interface TestDatabase {
  /** Of the account that owns the tables. */
  readonly owner: Key;
  /** Of the account the core has. */
  readonly core: Key;
}

const PASSWORD = "test-only";
/** Accounts belong to the whole server, so tests that run at once must not make them at once. */
const MAKES_ACCOUNTS = 1;

/** A database of its own, gone when the test is over. */
export async function makeDatabase(
  files?: readonly TableFile[],
): Promise<TestDatabase> {
  const name = `test_${randomUUID().replaceAll("-", "")}`;
  await onServer(async (server) => {
    // Several statements in one call are one transaction, so the lock goes at its end.
    await server.query(`select pg_advisory_xact_lock(${MAKES_ACCOUNTS}); do $$ begin
        if not exists (select from pg_roles where rolname = 'vizzori_core') then
          create role vizzori_core login password '${PASSWORD}';
        end if;
      end $$`);
    await server.query(`create database ${name}`);
  });
  onTestFinished(() =>
    onServer((server) => server.query(`drop database ${name} with (force)`)),
  );
  const owner = addressOf(name);
  const applied = await using(owner, async (database) =>
    applyTables(database, files ?? (await readTableFiles())),
  );
  if (!applied.ok) throw new Error(applied.problem);
  return { owner, core: addressOf(name, "vizzori_core") };
}

export async function using<T>(
  address: Key,
  work: (database: Database) => Promise<T>,
): Promise<T> {
  const database = await connect(address);
  try {
    return await work(database);
  } finally {
    await database.close();
  }
}

/** The same address by another way, such as through a wire that a test can cut. */
export function through(address: Key, port: number): Key {
  const url = new URL(address.reveal());
  url.host = `127.0.0.1:${port}`;
  return new Key(url.href);
}

/**
 * Not with the connection of the core: that one gives up after ten seconds, and on a busy disk Postgres
 * needs longer to copy the files of a new database.
 */
async function onServer(
  work: (server: pg.Client) => Promise<unknown>,
): Promise<void> {
  const server = new pg.Client({ connectionString: SERVER });
  await server.connect();
  try {
    await work(server);
  } finally {
    await server.end();
  }
}

function addressOf(database: string, account?: string): Key {
  const url = new URL(SERVER ?? "");
  url.pathname = `/${database}`;
  if (account !== undefined) {
    url.username = account;
    url.password = PASSWORD;
  }
  return new Key(url.href);
}
