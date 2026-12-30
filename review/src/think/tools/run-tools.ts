import type { Limit } from "../../model/meter.ts";
import type { ToolCall, ToolResult } from "../../model/question.ts";
import type { Tool, ToolAnswer } from "./tool.ts";

/** So many tools work at the same time. Each may be a process of git. */
const AT_ONCE = 4;

interface Room {
  /** How the model sees a text. */
  readonly show: (text: string) => string;
  /** What to say instead, when the texts of this turn may not get this long. */
  readonly refusal: (texts: string) => ToolAnswer | undefined;
}

export interface ToolResults {
  readonly results: readonly ToolResult[];
  /** The limit because of which the model was told that nothing more comes. */
  readonly over: Limit | undefined;
}

/**
 * Answers every call. What does not fit is not shown, and then the tool did not read it for the model
 * either. Once nothing more may come, no further tool works.
 */
export async function runTools(
  tools: readonly Tool[],
  calls: readonly ToolCall[],
  { show, refusal }: Room,
  signal: AbortSignal,
): Promise<ToolResults | "stopped"> {
  const results: ToolResult[] = [];
  let texts = "";
  let over: Limit | undefined;
  const take = (id: string, answer: ToolAnswer): void => {
    const text = show(answer.text);
    const instead = refusal(texts + text);
    const { ok, text: given } = instead ?? { ...answer, text };
    if (instead === undefined) answer.onShown?.();
    over ??= instead?.over;
    texts += given;
    results.push({ callId: id, ok, text: given });
  };
  try {
    for (let from = 0; from < calls.length; from += AT_ONCE) {
      const together = calls.slice(from, from + AT_ONCE);
      const before = refusal(texts);
      const answers =
        before === undefined
          ? await Promise.all(
              together.map((call) => runTool(tools, call, signal)),
            )
          : together.map(() => before);
      over ??= before?.over;
      answers.forEach((answer, at) => {
        take(together[at]?.id ?? "", answer);
      });
    }
    return { results, over };
  } catch (error) {
    if (signal.aborted) return "stopped";
    throw error;
  }
}

async function runTool(
  tools: readonly Tool[],
  { name, input }: ToolCall,
  signal: AbortSignal,
): Promise<ToolAnswer> {
  const tool = tools.find((one) => one.name === name);
  if (tool === undefined) {
    const known = tools.map((one) => one.name).join(", ");
    return {
      ok: false,
      text: `There is no tool ${name}. There are: ${known}.`,
    };
  }
  return tool.run(input, signal);
}
