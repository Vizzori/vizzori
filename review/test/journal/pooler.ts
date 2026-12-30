import { connect, createServer, type Socket } from "node:net";
import { onTestFinished } from "vitest";
import { portOf } from "./wire.ts";

/** Which of the free connections a transaction gets, or that a client keeps its own. */
export type Gives = "the last one" | "the longest free" | "one for a session";

export interface Pool {
  readonly gives: Gives;
  /** So many connections to Postgres it opens at most. Whoever finds none free waits. */
  readonly most?: number;
  /** Gives a connection for one statement, so it refuses to begin a transaction. */
  readonly onlyStatements?: boolean;
}

/**
 * Stands between us and a real Postgres as a pooler does: each client signs in, and then its
 * connection goes into a pool from which every transaction takes one. It speaks just enough of the
 * protocol for that: a letter, a length, and the rest.
 */
export async function poolerTo(
  address: string,
  { gives, most = Infinity, onlyStatements = false }: Pool,
): Promise<{ readonly port: number }> {
  const { hostname, port } = new URL(address);
  const free: Server[] = [];
  const waiting: Client[] = [];
  const sockets = new Set<Socket>();
  let opened = 0;
  const know = (socket: Socket): Socket => {
    sockets.add(socket);
    socket.on("error", () => {});
    return socket;
  };
  const give = (server: Server, client: Client): void => {
    server.client = client;
    client.server = server;
    for (const message of client.queued.splice(0)) server.socket.write(message);
  };
  const release = (server: Server): void => {
    server.client = undefined;
    const next = waiting.shift();
    if (next) give(server, next);
    else free.push(server);
  };
  const open = (client: Client): Server => {
    opened += 1;
    const server: Server = {
      socket: know(connect(Number(port), hostname)),
      client,
      left: Buffer.alloc(0),
    };
    server.socket.on("data", (data: Buffer) => {
      server.left = Buffer.concat([server.left, data]);
      const { messages, rest } = cut(server.left);
      server.left = rest;
      for (const message of messages) {
        const { client: asked } = server;
        // Ready, and in no transaction.
        if (
          gives !== "one for a session" &&
          message[0] === 0x5a &&
          message[5] === 0x49
        )
          release(server);
        asked?.socket.write(message);
      }
    });
    return server;
  };
  const front = createServer((near) => {
    const client: Client = {
      socket: know(near),
      queued: [],
      server: undefined,
    };
    if (opened < most) client.server = open(client);
    let greeted = false;
    let left: Buffer = Buffer.alloc(0);
    near.on("data", (data: Buffer) => {
      left = Buffer.concat([left, data]);
      if (!greeted) {
        // The very first message has no letter.
        if (left.length < 4 || left.length < left.readInt32BE(0)) return;
        greeted = true;
        const size = left.readInt32BE(0);
        if (client.server) client.server.socket.write(left.subarray(0, size));
        else near.write(WELCOME);
        left = left.subarray(size);
      }
      const { messages, rest } = cut(left);
      left = rest;
      for (const message of messages) {
        // Goodbye is for the pooler and not for Postgres.
        if (message[0] === 0x58) continue;
        if (onlyStatements && message.toString("latin1", 5, 10) === "begin") {
          near.end(NO_TRANSACTIONS);
          return;
        }
        if (client.server?.client === client) {
          client.server.socket.write(message);
          continue;
        }
        client.queued.push(message);
        const server = gives === "the last one" ? free.pop() : free.shift();
        if (server) give(server, client);
        else if (!waiting.includes(client)) waiting.push(client);
      }
    });
    near.on("close", () => {
      const at = waiting.indexOf(client);
      if (at >= 0) waiting.splice(at, 1);
      if (client.server?.client !== client) return;
      // What it had begun is taken back, and then the next one gets the connection.
      client.server.client = undefined;
      client.server.socket.write(framed("Q", "rollback\0"));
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

interface Client {
  readonly socket: Socket;
  /** What it said while no connection was free. */
  readonly queued: Buffer[];
  server: Server | undefined;
}

interface Server {
  readonly socket: Socket;
  client: Client | undefined;
  left: Buffer;
}

function framed(letter: string, text: string): Buffer {
  const message = Buffer.alloc(5 + text.length);
  message.write(letter, 0, "latin1");
  message.writeInt32BE(4 + text.length, 1);
  message.write(text, 5, "latin1");
  return message;
}

/** It lets a client in by itself: no password is needed, and it is ready. */
const WELCOME = Buffer.concat([framed("R", "\0\0\0\0"), framed("Z", "I")]);
/** Word for word what PgBouncer says. */
const NO_TRANSACTIONS = framed(
  "E",
  "SFATAL\0C08P01\0Mtransaction blocks not allowed in statement pooling mode\0\0",
);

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
