import { randomUUID } from "node:crypto";
import { atLeast, orNull, TEXT } from "../shape/shape.ts";
import type { Shift } from "./postgres/shift.ts";

/**
 * Who the people are that the journal names. An entry stays for good and holds only the id. A name can
 * be changed here, and taken away.
 */
export interface People {
  /** The same account has the same id. It is made by chance, so nobody can guess whose it is. */
  idOf(person: {
    readonly account: string;
    readonly name: string;
  }): Promise<string>;
  /** Nothing when nobody has this id, or when the name was taken away. */
  nameOf(id: string): Promise<string | undefined>;
  /** Afterwards nothing leads from the id to the person. When they come again, they get another one. */
  forget(id: string): Promise<void>;
}

const ID = atLeast({ id: TEXT });
const NAMED = atLeast({ name: orNull(TEXT) });

export function peopleOf(shift: Shift): People {
  return {
    idOf: ({ account, name }) => {
      const made = `p-${randomUUID().replaceAll("-", "")}`;
      return shift.do(async (database) => {
        const [row] = await database.ask(
          `insert into core.people (id, account, name) values ($1, $2, $3)
           on conflict (account) do update set name = excluded.name returning id`,
          [made, account, name],
        );
        if (!ID.holds(row)) throw new Error("the person has no id");
        return row.id;
      });
    },
    nameOf: (id) =>
      shift.do(async (database) => {
        const [row] = await database.ask(
          "select name from core.people where id = $1",
          [id],
        );
        return NAMED.holds(row) ? (row.name ?? undefined) : undefined;
      }),
    forget: (id) =>
      shift.do(async (database) => {
        await database.ask(
          "update core.people set account = null, name = null where id = $1",
          [id],
        );
      }),
  };
}
