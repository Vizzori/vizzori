import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { objectOf, TEXT, type Check } from "../shape/shape.ts";
import type { Database } from "./postgres/database.ts";

/** One change of the tables. Once it was applied anywhere, it stays as it is. */
export interface TableFile {
  readonly name: string;
  readonly sql: string;
}

export type Applied =
  | { readonly ok: true; readonly names: readonly string[] }
  | { readonly ok: false; readonly problem: string };

/** The changes of this release, in their order: `0001-journal.sql`, `0002-...`. */
export async function readTableFiles(): Promise<readonly TableFile[]> {
  const folder = new URL("../../tables/", import.meta.url);
  const names = (await readdir(folder)).toSorted();
  for (const [at, name] of names.entries())
    if (!name.startsWith(`${String(at + 1).padStart(4, "0")}-`))
      throw new Error(`${name} is not the next number in tables/`);
  return Promise.all(
    names.map(async (name) => {
      const sql = await readFile(new URL(name, folder), "utf8");
      // The same file on Windows, where git may write other line ends.
      return { name, sql: sql.replaceAll("\r\n", "\n") };
    }),
  );
}

/** Any number of ours. Whoever changes the tables has it, so two never do it at once. */
const CHANGES_THE_TABLES = 7_301_001;

const DONE: Check<{ readonly name: string; readonly sha256: string }> =
  objectOf({ name: TEXT, sha256: TEXT });

/**
 * Brings the tables to the state this release needs, all of it or nothing. The account that does this
 * owns the tables, and is another one than that of the core.
 */
export function applyTables(
  database: Database,
  files: readonly TableFile[],
): Promise<Applied> {
  return database.whole(async () => {
    await database.ask("select pg_advisory_xact_lock($1)", [
      CHANGES_THE_TABLES,
    ]);
    await database.run(`
      create schema if not exists vizzori;
      create table if not exists vizzori.table_files (
        name text primary key,
        sha256 text not null,
        at timestamptz not null default clock_timestamp()
      )`);
    const done = await database.ask(
      "select name, sha256 from vizzori.table_files order by name",
    );
    const problem = problemWith(done, files);
    if (problem !== undefined) return { ok: false, problem };
    const missing = files.slice(done.length);
    for (const file of missing) {
      await database.run(file.sql);
      await database.ask(
        "insert into vizzori.table_files (name, sha256) values ($1, $2)",
        [file.name, hashOf(file)],
      );
    }
    return { ok: true, names: missing.map(({ name }) => name) };
  });
}

function problemWith(
  done: readonly unknown[],
  files: readonly TableFile[],
): string | undefined {
  for (const [at, row] of done.entries()) {
    const file = files[at];
    if (!DONE.holds(row)) return "the list of applied files cannot be read";
    if (row.name !== file?.name)
      return `the database has ${row.name}, which this release does not know`;
    if (row.sha256 !== hashOf(file))
      return `${row.name} is not the file that was applied`;
  }
  return undefined;
}

const hashOf = ({ sql }: TableFile): string =>
  createHash("sha256").update(sql).digest("hex");
