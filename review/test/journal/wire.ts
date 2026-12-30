import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import { onTestFinished } from "vitest";

export interface Wire {
  readonly port: number;
  /** Everything that goes through breaks, and nobody gets through any more. */
  cut(): void;
  mend(): void;
  /** Nobody listens there any more, and that stays so. */
  close(): void;
  /**
   * The next time Postgres says that it has kept something, the wire breaks before anybody hears it.
   */
  loseTheNextAnswer(): void;
}

/** What a commit is answered with. */
const KEPT = Buffer.from("COMMIT\0");

/** Stands between us and Postgres, as a network does. */
export async function wireTo(address: string): Promise<Wire> {
  const { hostname, port } = new URL(address);
  const open = new Set<Socket>();
  let whole = true;
  let loses = false;
  const cut = (): void => {
    whole = false;
    for (const socket of open) socket.destroy();
  };
  const server = createServer((near) => {
    if (!whole) {
      near.destroy();
      return;
    }
    const far = connect(Number(port), hostname);
    for (const [one, other] of [
      [near, far],
      [far, near],
    ] as const) {
      open.add(one);
      one.on("error", () => {});
      one.on("close", () => {
        open.delete(one);
        other.destroy();
      });
      one.on("data", (data: Buffer) => {
        if (loses && one === far && data.includes(KEPT)) {
          loses = false;
          near.destroy();
        } else other.write(data);
      });
    }
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const close = (): void => {
    cut();
    server.close();
  };
  onTestFinished(close);
  return {
    port: portOf(server.address()),
    cut,
    mend: () => (whole = true),
    close,
    loseTheNextAnswer: () => (loses = true),
  };
}

export function portOf(address: AddressInfo | string | null): number {
  if (address === null || typeof address === "string")
    throw new Error("the wire has no port");
  return address.port;
}
