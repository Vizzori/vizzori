import { connect, createServer, type Socket } from "node:net";
import { onTestFinished } from "vitest";
import { portOf } from "./wire.ts";

/** Which of the free connections a transaction gets, or that a client keeps its own. */
export type Gives = "the last one" | "the longest free" | "one for a session";

/**
 * Stands between us and a real Postgres as a pooler does: each client signs in, and then its
 * connection goes into a pool from which every transaction takes one. It speaks just enough of the
 * protocol for that: a letter, a length, and the rest.
 */
export async function poolerTo(
  address: string,
  gives: Gives,
): Promise<{ readonly port: number }> {
  const { hostname, port } = new URL(address);
  const free: Server[] = [];
  const sockets = new Set<Socket>();
  const know = (socket: Socket): Socket => {
    sockets.add(socket);
    socket.on("error", () => {});
    return socket;
  };
  const front = createServer((near) => {
    know(near);
    const first: Server = {
      socket: know(connect(Number(port), hostname)),
      client: near,
      left: Buffer.alloc(0),
    };
    let mine: Server | undefined = first;
    let greeted = false;
    let left: Buffer = Buffer.alloc(0);
    near.on("data", (data: Buffer) => {
      left = Buffer.concat([left, data]);
      if (!greeted) {
        // The very first message has no letter.
        if (left.length < 4 || left.length < left.readInt32BE(0)) return;
        greeted = true;
        const size = left.readInt32BE(0);
        first.socket.write(left.subarray(0, size));
        left = left.subarray(size);
      }
      const { messages, rest } = cut(left);
      left = rest;
      for (const message of messages) {
        // Goodbye is for the pooler and not for Postgres.
        if (message[0] === 0x58) continue;
        if (mine === undefined || mine.client !== near) {
          mine = gives === "the last one" ? free.pop() : free.shift();
          if (mine === undefined) throw new Error("the pool is empty");
          mine.client = near;
        }
        mine.socket.write(message);
      }
    });
    first.socket.on("data", (data: Buffer) => {
      first.left = Buffer.concat([first.left, data]);
      const { messages, rest } = cut(first.left);
      first.left = rest;
      for (const message of messages) {
        const { client } = first;
        // Ready, and in no transaction.
        if (
          gives !== "one for a session" &&
          message[0] === 0x5a &&
          message[5] === 0x49
        ) {
          first.client = undefined;
          free.push(first);
        }
        client?.write(message);
      }
    });
  });
  await new Promise<void>((resolve) => {
    front.listen(0, "127.0.0.1", resolve);
  });
  onTestFinished(() => {
    for (const socket of sockets) socket.destroy();
    front.close();
  });
  return { port: portOf(front.address()) };
}

interface Server {
  readonly socket: Socket;
  client: Socket | undefined;
  left: Buffer;
}

/** The whole messages at the beginning, and what is still to come. */
function cut(data: Buffer): {
  readonly messages: readonly Buffer[];
  readonly rest: Buffer;
} {
  const messages: Buffer[] = [];
  let at = 0;
  while (data.length - at >= 5) {
    const end = at + 1 + data.readInt32BE(at + 1);
    if (end > data.length) break;
    messages.push(data.subarray(at, end));
    at = end;
  }
  return { messages, rest: data.subarray(at) };
}
