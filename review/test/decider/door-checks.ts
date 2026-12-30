import { expect, test } from "vitest";
import type { Order } from "../../src/decider/door.ts";
import type { Behaviour, StandIn } from "./stand-in.ts";

const ORDER: Order = {
  name: "T1/look.bugs/1",
  run: { step: "look", item: "bugs", number: 1 },
  from: ["collect/1"],
  limit: { microDollars: 100, timeMs: 1_000 },
};

/** What holds for everyone behind the door. Whoever comes later is called with the same checks. */
export function checkDoor(
  who: string,
  make: (behaves: () => Behaviour) => StandIn,
): void {
  const { name } = ORDER;
  const done = { status: "ok", microDollars: 3 } as const;

  test(`ARCH-CORE-DOOR: ${who}: started twice, it works once`, async () => {
    const { door, calls } = make(() => done);
    await door.start(ORDER);
    await door.start(ORDER);
    expect(calls).toEqual([`start ${name}`]);
  });

  test(`ARCH-CORE-DOOR: ${who}: the end can be asked for as often as one likes`, async () => {
    const { door } = make(() => done);
    await door.start(ORDER);
    expect(await door.state(name)).toBe("under way");
    let signs = 0;
    await door.listen(name, () => signs++);
    await door.listen(name, () => signs++);
    expect(signs).toBeGreaterThanOrEqual(1);
    expect(await door.state(name)).toBe("ended");
    expect(await door.result(name)).toEqual(done);
    expect(await door.result(name)).toEqual(done);
  });

  test(`ARCH-CORE-DOOR: ${who}: told to stop, it ends with what it cost`, async () => {
    const { door, calls } = make(() => "works on");
    await door.start(ORDER);
    await door.stop(name);
    await door.stop(name);
    await door.listen(name, () => {});
    expect(await door.result(name)).toMatchObject({ status: "cancelled" });
    expect(calls).toEqual([`start ${name}`, `stop ${name}`]);
  });

  test(`ARCH-CORE-DOOR: ${who}: a stop that comes too late changes nothing`, async () => {
    const { door } = make(() => done);
    await door.start(ORDER);
    await door.listen(name, () => {});
    await door.stop(name);
    expect(await door.result(name)).toEqual(done);
  });

  test(`ARCH-CORE-DOOR: ${who}: the same remarks are handed on once`, async () => {
    const { door, calls } = make(() => "works on");
    await door.start(ORDER);
    await door.send(name, "check/1");
    await door.send(name, "check/1");
    expect(calls).toEqual([`start ${name}`, `send ${name}`]);
  });

  test(`ARCH-CORE-DOOR: ${who}: nobody claims that an unknown run works`, async () => {
    const { door } = make(() => done);
    expect(await door.state("T1/look.bugs/9")).toBe("unknown");
  });

  test(`ARCH-CORE-DOOR: ${who}: what a run cost can be asked for, and one that never began cost nothing`, async () => {
    const { door } = make(() => done);
    await door.start(ORDER);
    await door.listen(name, () => {});
    expect(await door.cost(name)).toEqual({ microDollars: 3 });
    expect(await door.cost("T1/look.bugs/9")).toEqual({ microDollars: 0 });
  });

  test(`ARCH-CORE-DOOR: ${who}: stopped before it was started, it never starts`, async () => {
    const { door, calls } = make(() => done);
    await door.stop(name);
    await door.start(ORDER);
    expect(calls).toEqual([`stop ${name}`]);
    expect(await door.state(name)).toBe("unknown");
  });
}
