import {
  createServer,
  type IncomingHttpHeaders,
  type ServerResponse,
} from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import { onTestFinished } from "vitest";
import { MODEL, TOKEN } from "./names.ts";

export type Part =
  | { readonly text: string }
  | { readonly thinking: string }
  | { readonly tool: string; readonly input: object };

/** An answer in words, or one that calls tools. */
export interface Say {
  readonly kind: "answer";
  readonly parts: readonly Part[];
  readonly tokens?: {
    readonly input: number;
    readonly output: number;
    readonly cacheRead?: number;
    readonly cacheWrite?: number;
  };
  readonly delayMs?: number;
  /** The model that answers, as the provider names it. */
  readonly model?: string;
  /** Why the answer ends. Without it: because it is finished, or calls a tool. */
  readonly stop?: string;
  /** The first part comes, and then this. */
  readonly breaksOff?: "cut" | "silence" | "overloaded";
}

/** Bytes as they are, for an answer no provider should give. */
export interface Raw {
  readonly kind: "raw";
  readonly status: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body: string;
}

export type StubStep =
  | Say
  | Raw
  | { readonly kind: "refusal"; readonly category?: string }
  | {
      readonly kind: "error";
      readonly status: number;
      readonly message?: string;
      readonly retryAfterSeconds?: number;
    }
  | { readonly kind: "nothing"; readonly then: "silence" | "cut" };

/** Too many requests, and longer to wait than a review may take. */
export const PAUSE_OF_AN_HOUR: Raw = {
  kind: "raw",
  status: 429,
  headers: { "content-type": "application/json", "retry-after": "3600" },
  body: '{"type":"error","error":{"type":"rate_limit_error","message":"Slow down."}}',
};

export interface Asked {
  readonly headers: IncomingHttpHeaders;
  readonly body: unknown;
}

export interface Stub {
  readonly url: string;
  /** What was asked so far, in order. */
  requests(): readonly Asked[];
  /** How many requests are open: somebody still waits for the answer. */
  waiting(): number;
  /** How many steps nobody has asked for yet. */
  stepsLeft(): number;
}

/** The answers for one agent among several that ask at the same time. */
export interface Lane {
  /** Every one of these texts stands in the body of its requests, and never all in those of another. */
  readonly when: readonly string[];
  readonly steps: readonly StubStep[];
}

/** Answers for one agent, or for each of several its own. */
export type Script = readonly StubStep[] | readonly Lane[];

const lanesOf = (script: Script): readonly Lane[] => {
  const lanes = script.flatMap((one) => ("when" in one ? [one] : []));
  const steps = script.flatMap((one) => ("when" in one ? [] : [one]));
  return lanes.length > 0 ? lanes : [{ when: [], steps }];
};

/**
 * A small server in the place of the provider. It knows no model: the first request gets the first
 * step, the second one the second. A request that no step is left for is refused, so a program that
 * asks too much fails its test.
 *
 * With lanes each agent gets its own answers, whoever asks first. A request that fits no lane, or more
 * than one, is refused as well: a test must not pass by luck.
 *
 * What `aside` has an answer for takes no step and is not in the list of requests.
 */
export async function startStub(
  script: Script,
  aside: (body: string) => StubStep | undefined = () => undefined,
): Promise<Stub> {
  const lanes = lanesOf(script).map((lane) => ({
    ...lane,
    left: [...lane.steps],
  }));
  const asked: Asked[] = [];
  let open = 0;
  const server = createServer((request, response) => {
    open += 1;
    response.on("close", () => (open -= 1));
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      if (request.headers["x-api-key"] !== TOKEN)
        return refuse(response, 401, "this is not the token of the test");
      const body = Buffer.concat(chunks).toString("utf8");
      const answered = aside(body);
      const model = modelIn(body);
      if (answered !== undefined) return void play(answered, model, response);
      const fitting = lanes.filter(({ when }) =>
        when.every((text) => body.includes(text)),
      );
      asked.push({ headers: request.headers, body: JSON.parse(body) });
      if (fitting.length !== 1)
        return refuse(
          response,
          400,
          `${fitting.length} lanes fit this request`,
        );
      const step = fitting[0]?.left.shift();
      return step === undefined
        ? refuse(response, 400, "no step is left for this request")
        : void play(step, model, response);
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("the stub has no port");
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests: () => [...asked],
    waiting: () => open,
    stepsLeft: () => lanes.reduce((sum, { left }) => sum + left.length, 0),
  };
}

function modelIn(body: string): string {
  const read: unknown = JSON.parse(body);
  return typeof read === "object" &&
    read !== null &&
    "model" in read &&
    typeof read.model === "string"
    ? read.model
    : MODEL;
}

/** The model that was asked answers, unless the step names another. */
async function play(
  step: StubStep,
  asked: string,
  response: ServerResponse,
): Promise<void> {
  switch (step.kind) {
    case "answer":
      await wait(step.delayMs ?? 0);
      return stream(response, { model: asked, ...step });
    case "refusal": {
      const { category = null } = step;
      return stream(
        response,
        { parts: [], stop: "refusal", model: asked },
        { category },
      );
    }
    case "error":
      if (step.retryAfterSeconds !== undefined)
        response.setHeader("retry-after", step.retryAfterSeconds);
      return refuse(response, step.status, step.message ?? "as the test asked");
    case "raw":
      response.writeHead(step.status, step.headers).end(step.body);
      return undefined;
    case "nothing":
      // Without the cut the connection stays open, and nothing comes.
      if (step.then === "cut") response.destroy();
      return undefined;
  }
}

function refuse(response: ServerResponse, status: number, message: string) {
  response
    .writeHead(status, { "content-type": "application/json" })
    .end(
      JSON.stringify({ type: "error", error: { type: "api_error", message } }),
    );
}

interface Event {
  readonly type: string;
  readonly [field: string]: unknown;
}

/** The events of one answer, as the provider documents them for a stream. */
function stream(
  response: ServerResponse,
  {
    parts,
    tokens = { input: 100, output: 10 },
    model = MODEL,
    stop = parts.some((part) => "tool" in part) ? "tool_use" : "end_turn",
    breaksOff,
  }: Omit<Say, "kind">,
  whyRefused?: object,
): void {
  const message = {
    id: "msg_stub",
    type: "message",
    role: "assistant",
    model,
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: {
      input_tokens: tokens.input,
      cache_creation_input_tokens: tokens.cacheWrite ?? 0,
      cache_read_input_tokens: tokens.cacheRead ?? 0,
      output_tokens: 1,
    },
  };
  const blocks = parts.map((part, index) => [
    { type: "content_block_start", index, ...beginningOf(part, index) },
    ...deltasOf(part).map((delta) => ({
      type: "content_block_delta",
      index,
      delta,
    })),
    { type: "content_block_stop", index },
  ]);
  const send = (events: readonly Event[]): void => {
    for (const event of events)
      response.write(
        `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
      );
  };
  response.writeHead(200, { "content-type": "text/event-stream" });
  send([{ type: "message_start", message }]);
  if (breaksOff !== undefined) {
    send((blocks[0] ?? []).slice(0, -1));
    if (breaksOff === "overloaded") {
      const error = { type: "overloaded_error", message: "Overloaded" };
      send([{ type: "error", error }]);
      response.end();
    }
    // What was written leaves first. Else it would be a cut before the answer.
    if (breaksOff === "cut") setTimeout(() => response.destroy(), 50);
    return;
  }
  send([
    ...blocks.flat(),
    {
      type: "message_delta",
      delta: {
        stop_reason: stop,
        stop_sequence: null,
        ...(whyRefused === undefined ? {} : { stop_details: whyRefused }),
      },
      usage: { output_tokens: tokens.output },
    },
    { type: "message_stop" },
  ]);
  response.end();
}

function beginningOf(part: Part, index: number): object {
  if ("tool" in part) {
    const id = `toolu_stub_${index}`;
    return {
      content_block: { type: "tool_use", id, name: part.tool, input: {} },
    };
  }
  return {
    content_block:
      "text" in part
        ? { type: "text", text: "" }
        : { type: "thinking", thinking: "", signature: "" },
  };
}

function deltasOf(part: Part): readonly object[] {
  if ("tool" in part)
    return [
      { type: "input_json_delta", partial_json: JSON.stringify(part.input) },
    ];
  return "text" in part
    ? [{ type: "text_delta", text: part.text }]
    : [
        { type: "thinking_delta", thinking: part.thinking },
        { type: "signature_delta", signature: "signature_of_the_stub" },
      ];
}

/** An answer whose token counts are given as they are, right or wrong. */
export function wire(usage: Readonly<Record<string, unknown>>): Raw {
  const events = [
    {
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: MODEL,
        content: [],
        stop_reason: null,
        usage,
      },
    },
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "" },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "Fine." },
    },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: "end_turn" },
      usage: { output_tokens: 1 },
    },
    { type: "message_stop" },
  ];
  return {
    kind: "raw",
    status: 200,
    headers: { "content-type": "text/event-stream" },
    body: events
      .map(
        (event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
      )
      .join(""),
  };
}
