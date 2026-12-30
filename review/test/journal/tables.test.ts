import { describe, expect, test } from "vitest";
import type { Key } from "../../src/access/access.ts";
import { beginShift } from "../../src/journal/postgres/shift.ts";
import { objectOf, TEXT } from "../../src/shape/shape.ts";
import { applyTables, readTableFiles } from "../../src/journal/tables.ts";
import { NO_POSTGRES, makeDatabase, using } from "./test-database.ts";

const FILES = await readTableFiles();

/** Everything the tables consist of, as Postgres itself tells it. */
const SHAPE_OF_ALL = `
  select table_schema || '.' || table_name || '.' || column_name || ' ' || data_type || ' '
    || is_nullable || ' ' || coalesce(column_default, '') as line
  from information_schema.columns where table_schema in ('core', 'vizzori')
  union all select indexdef from pg_indexes where schemaname in ('core', 'vizzori')
  union all select conrelid::regclass || ' ' || pg_get_constraintdef(oid) from pg_constraint
    where connamespace in (to_regnamespace('core'), to_regnamespace('vizzori'))
  union all select table_schema || '.' || table_name || ' ' || grantee || ' ' || privilege_type
    from information_schema.role_table_grants where table_schema in ('core', 'vizzori')
  order by line`;

/** The columns without which no row can be added. */
const NEEDED = `
  select table_schema || '.' || table_name as "table", column_name as "column"
  from information_schema.columns where table_schema in ('core', 'vizzori')
    and is_nullable = 'NO' and column_default is null and is_identity = 'NO'
  order by 1, 2`;
const ofTable = objectOf({ table: TEXT, column: TEXT });
const tableOf = (row: unknown): string => {
  if (!ofTable.holds(row)) throw new Error("not a column");
  return row.table;
};

describe.skipIf(NO_POSTGRES)("the tables", () => {
  test.each(FILES.map((_, count) => count))(
    "ARCH-CORE-DATABASE: from the state after %i files they become the same",
    async (count) => {
      const older = await makeDatabase(FILES.slice(0, count));
      const fresh = await makeDatabase();
      const applied = await using(older.owner, (database) =>
        applyTables(database, FILES),
      );
      expect(applied).toEqual({
        ok: true,
        names: FILES.slice(count).map(({ name }) => name),
      });
      const [became, made] = await Promise.all(
        [older, fresh].map(({ owner }) =>
          using(owner, (database) => database.ask(SHAPE_OF_ALL)),
        ),
      );
      expect(became).toEqual(made);
    },
  );

  test("ARCH-CORE-DATABASE: a second time changes nothing", async () => {
    const { owner } = await makeDatabase();
    expect(
      await using(owner, (database) => applyTables(database, FILES)),
    ).toEqual({ ok: true, names: [] });
  });

  /** The first two are from before anybody had a journal to keep, and the second one says so. */
  test.each(FILES.map((_, at) => at + 1).filter((count) => count >= 2))(
    "ARCH-CORE-DATABASE: a release that knows only %i of the files can add a row to each of its tables",
    async (count) => {
      const [older, newest] = await Promise.all([
        makeDatabase(FILES.slice(0, count)),
        makeDatabase(),
      ]);
      const [known = [], needed = []] = await Promise.all(
        [older, newest].map(({ owner }) =>
          using(owner, (database) => database.ask(NEEDED)),
        ),
      );
      const itsTables = new Set(known.map(tableOf));
      // It may need fewer of them than it knows, and never one it does not know.
      expect(known).toEqual(
        expect.arrayContaining(
          needed.filter((row) => itsTables.has(tableOf(row))),
        ),
      );
    },
  );

  test("ARCH-CORE-DATABASE: two at once apply each file once", async () => {
    const { owner } = await makeDatabase([]);
    const both = await Promise.all(
      [1, 2].map(() =>
        using(owner, (database) => applyTables(database, FILES)),
      ),
    );
    expect(
      both.flatMap((applied) => (applied.ok ? applied.names : ["refused"])),
    ).toEqual(FILES.map(({ name }) => name));
  });

  test("ARCH-CORE-DATABASE: a file that was changed after it was applied is refused", async () => {
    const { owner } = await makeDatabase();
    const changed = FILES.map((file) => ({ ...file, sql: `${file.sql} ` }));
    expect(
      await using(owner, (database) => applyTables(database, changed)),
    ).toEqual({
      ok: false,
      problem: "0001-journal.sql is not the file that was applied",
    });
  });

  test("ARCH-CORE-DATABASE: an older release leaves newer tables alone", async () => {
    const newer = { name: "9999-newer.sql", sql: "create table newer ()" };
    const { owner } = await makeDatabase([...FILES, newer]);
    expect(
      await using(owner, (database) => applyTables(database, FILES)),
    ).toEqual({
      ok: false,
      problem:
        "the database has 9999-newer.sql, which this release does not know",
    });
  });

  test("ARCH-CORE-DATABASE: a file that fails leaves nothing of itself or of the others", async () => {
    const { owner } = await makeDatabase([]);
    const broken = {
      name: "9999-broken.sql",
      sql: "create table half (); select 1 / 0",
    };
    await using(owner, async (database) => {
      await expect(applyTables(database, [...FILES, broken])).rejects.toThrow(
        "division by zero",
      );
      const { owner: other } = await makeDatabase([]);
      expect(await database.ask(SHAPE_OF_ALL)).toEqual(
        await using(other, (empty) => empty.ask(SHAPE_OF_ALL)),
      );
    });
  });
});

describe.skipIf(NO_POSTGRES)("a core and its tables", () => {
  const lead = async (address: Key): Promise<void> => {
    const shift = await beginShift({
      address,
      pauseMs: 20,
      signal: AbortSignal.timeout(10_000),
      hear: () => {},
    });
    await shift.end();
  };

  test.each(FILES.map((_, count) => count))(
    "ARCH-CORE-DATABASE: after only %i of the files it does not begin, and says what is missing",
    async (count) => {
      const { core } = await makeDatabase(FILES.slice(0, count));
      await expect(lead(core)).rejects.toThrow(
        `the tables are older than this release, which needs ${FILES.at(-1)?.name}`,
      );
    },
  );

  test("ARCH-CORE-DATABASE: an older release can be put back before newer tables", async () => {
    const newer = { name: "9999-newer.sql", sql: "create table newer ()" };
    const { core } = await makeDatabase([...FILES, newer]);
    await expect(lead(core)).resolves.toBeUndefined();
  });
});

const WRITES_ELSEWHERE = [
  "update core.entries set number = number + 1",
  "delete from core.entries",
  "truncate core.entries",
  "update core.tasks set subject = 'other'",
  "delete from core.shifts",
  "update core.shifts set core = 'other'",
  "delete from core.people",
  "update core.people set id = 'p-1'",
  "alter table core.entries disable trigger all",
  "drop table core.entries",
  "delete from vizzori.table_files",
  "create table core.mine ()",
  "insert into settings.levels values (1)",
  "select * from settings.levels",
  "create schema mine",
  "create table public.mine ()",
];

describe.skipIf(NO_POSTGRES)("the account of the core", () => {
  test.each(WRITES_ELSEWHERE)(
    "ARCH-CORE-DATABASE: is refused: %s",
    async (sql) => {
      const { owner, core } = await makeDatabase();
      await using(owner, (database) =>
        database.run(
          "create schema settings; create table settings.levels (number integer)",
        ),
      );
      await expect(
        using(core, (database) => database.run(sql)),
      ).rejects.toMatchObject({ code: "42501" });
    },
  );
});
