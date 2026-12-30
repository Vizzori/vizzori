/** A message the way a code host reads it: a quotation ends at the first line with as many marks. */
function read(message: string): {
  readonly outside: string;
  readonly boxes: readonly string[];
} {
  const outside: string[] = [];
  const boxes: string[][] = [];
  let fence = "";
  for (const line of message.split("\n")) {
    const [marks = ""] = /^ {0,3}`{3,}/.exec(line) ?? [];
    if (fence === "" && marks !== "") {
      fence = marks.trim();
      boxes.push([]);
    } else if (
      fence !== "" &&
      /^ {0,3}`+\s*$/.test(line) &&
      line.trim().length >= fence.length
    )
      fence = "";
    else if (fence === "") outside.push(line);
    else boxes.at(-1)?.push(line);
  }
  if (fence !== "") throw new Error("a quotation has no end");
  return {
    outside: outside.join("\n"),
    boxes: boxes.map((lines) => lines.join("\n")),
  };
}

/** What a host takes for text, with its links, commands and mentions. */
export const outsideOf = (message: string): string => read(message).outside;

/** The quotations, from the top to the bottom. */
export const boxesOf = (message: string): readonly string[] =>
  read(message).boxes;

/** The line in which the message remembers what it showed. Nobody sees it on the page. */
export const recordLineOf = (message: string): string =>
  message
    .split("\n")
    .findLast((line) => line.startsWith("<!-- vizzori: shown ")) ?? "";

/** The text without the breaks that keep its lines short. */
export const unbroken = (text: string): string => text.replaceAll("\n", " ");

export interface Listed {
  readonly number: number;
  /** All that stands above the quotation. */
  readonly line: string;
  readonly box: string;
}

/** The findings that have a number, each with its quotation. */
export function listedIn(message: string): readonly Listed[] {
  const lines = message.split("\n");
  return lines.flatMap((line, at) => {
    const [, number] = /^\*\*(\d+)\. /.exec(line) ?? [];
    if (number === undefined) return [];
    const [box = ""] = boxesOf(lines.slice(at).join("\n"));
    return [{ number: Number(number), line, box }];
  });
}
