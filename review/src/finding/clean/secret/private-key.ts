import { isMixed, replaced, wordIn } from "./line-of-key.ts";

/** Takes a secret and gives what stands in its place. */
export type Cut = (key: string) => string;

/** One of the two marks around a key. Every other piece of a text split by it is what stands between. */
const MARK = /(-----(?:BEGIN|END) [A-Z0-9 ]{0,30}PRIVATE KEY(?: BLOCK)?-----)/;
const begins = (piece: string | undefined): boolean =>
  piece?.startsWith("-----BEGIN ") === true;

/** Before the body there may be lines such as `Proc-Type: 4,ENCRYPTED`, and an empty one. */
const BEFORE_BODY =
  /^[\s"'`+*#/>]{0,20}[A-Za-z-]{1,40}: [\w ,.:=+/<>@()-]{1,200}$/;
const NOTHING = /^(?:\\[nr]|[\s"'`+*#/>,;\\]){0,60}$/;
const LONGEST_LINE = 2_300;

/** Many lines in one, with signs for the breaks. */
const ON_ONE_LINE = /^[\w+/=\s\\]+$/;
const RUN = /[A-Za-z0-9+/]{16,}={0,2}/g;

/** A shorter or a simpler word is one of a program, such as `getSettingsOfTheWholeTeam`. */
const isPieceOfKey = (word: string): boolean =>
  word.length >= 40 || (word.length >= 16 && isMixed(word));

/**
 * Hides the lines of private keys. As many lines come out as went in, and the marks around a key stay.
 * Only what looks like a piece of a key goes: otherwise somebody could put his code between two such
 * marks, and nobody would review it.
 */
export function hidePrivateKeys(text: string, cut: Cut): string {
  if (!MARK.test(text)) return text;
  const lines = text.split("\n").map((line) => line.split(MARK));
  const ended = endsBelow(lines);
  let state: "outside" | "before" | "body" = "outside";
  /** Whether the end of this key is still to come. Until then a remark among its lines ends nothing. */
  let goesOn = false;
  let before: string | undefined;
  return lines
    .map((pieces, at) => {
      const [line = ""] = pieces;
      if (pieces.length > 1) {
        state = begins(pieces.at(-2)) ? "before" : "outside";
        goesOn = ended[at] === true;
        return pieces
          .map((piece, nth) =>
            nth % 2 === 0
              ? withoutRuns(piece, nth > 0 && nth < pieces.length - 1, cut)
              : piece,
          )
          .join("");
      }
      if (state === "outside") return line;
      const found = wordIn(line);
      // The last line of a key is as short as it happens to be.
      if (
        found !== undefined &&
        (isPieceOfKey(found.word) || state === "body")
      ) {
        const isLast = !isPieceOfKey(found.word);
        state = !isLast ? "body" : goesOn ? "before" : "outside";
        return replaced(line, found, cut);
      }
      if (goesOn) {
        const open = withoutQuoted(line, before, cut);
        before = open.before;
        if (open.line !== line) return open.line;
      }
      if (
        line.length > LONGEST_LINE ||
        !(NOTHING.test(line) || BEFORE_BODY.test(line))
      )
        state = goesOn ? "before" : "outside";
      return line;
    })
    .join("\n");
}

/** For each line, whether the next mark below it is the end of a key. */
function endsBelow(lines: readonly (readonly string[])[]): readonly boolean[] {
  let next = false;
  return lines
    .toReversed()
    .map((pieces) => {
      const below = next;
      if (pieces.length > 1) next = !begins(pieces[1]);
      return below;
    })
    .toReversed();
}

/** A piece of a key in a line with code around it, such as `key += "MIIE";`. */
const QUOTED = /(["'`])([A-Za-z0-9+/=\\]{16,2200})\1/g;
const SHORT_AND_QUOTED =
  /^([^"'`]{1,200}["'`])([A-Za-z0-9+/]{1,80}={0,2})(?=\\|["'`])/;

/** `before` is what stood in front of such a piece: behind the same words the last one may be short. */
function withoutQuoted(
  line: string,
  before: string | undefined,
  cut: Cut,
): { line: string; before: string | undefined } {
  if (line.length > LONGEST_LINE) return { line, before: undefined };
  const open = line.replace(
    QUOTED,
    (all: string, sign: string, word: string) =>
      isMixed(word) ? `${sign}${cut(word)}${sign}` : all,
  );
  if (open !== line)
    return { line: open, before: /^[^"'`]*["'`]/.exec(line)?.[0] };
  const [, words, last] = SHORT_AND_QUOTED.exec(line) ?? [];
  return words === undefined || last === undefined || words !== before
    ? { line, before: undefined }
    : {
        line: `${words}${cut(last)}${line.slice(words.length + last.length)}`,
        before: undefined,
      };
}

function withoutRuns(piece: string, between: boolean, cut: Cut): string {
  const runs = piece.match(RUN) ?? [];
  if (!runs.some(isPieceOfKey)) return piece;
  return between && ON_ONE_LINE.test(piece)
    ? cut(piece)
    : piece.replace(RUN, (run) => (isPieceOfKey(run) ? cut(run) : run));
}

/** As much of a key as somebody who shortened it left there. */
const REST_OF_KEY = /^(?:(?:\\[nr]|\s){0,10}[A-Za-z0-9+/=]{20,}){1,1000}/;

/** For a message, in which nobody counts lines: a whole key becomes one mark of ours, also a short one. */
export function cutPrivateKeys(text: string, cut: Cut): string {
  const pieces = text.split(MARK);
  let out = "";
  for (let at = 0; at < pieces.length; at += 1) {
    const [piece = "", next = "", end] = pieces.slice(at, at + 3);
    if (!begins(piece) || at % 2 === 0) out += piece;
    else if (end !== undefined && !begins(end)) {
      if (isBody(next)) out += cut(piece + next + end);
      else {
        const hidden = hidePrivateKeys(piece + next + end, cut).slice(
          piece.length,
          -end.length,
        );
        const [rest = ""] = REST_OF_KEY.exec(hidden) ?? [];
        out += cut(piece + rest) + hidden.slice(rest.length) + end;
      }
      at += 2;
    } else {
      const [rest = ""] = REST_OF_KEY.exec(next) ?? [];
      out += cut(piece + rest) + next.slice(rest.length);
      at += 1;
    }
  }
  return out;
}

const isBody = (text: string): boolean =>
  text
    .split(/\n|\\n/)
    .every(
      (line) =>
        line.length <= LONGEST_LINE &&
        (NOTHING.test(line) ||
          wordIn(line) !== undefined ||
          BEFORE_BODY.test(line)),
    );
