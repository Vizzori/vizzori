/** Takes a secret and gives what stands in its place. */
export type Cut = (key: string) => string;

/** One of the two marks around a key. Every other piece of a text split by it is what stands between. */
const MARK = /(-----(?:BEGIN|END) [A-Z0-9 ]{0,30}PRIVATE KEY(?: BLOCK)?-----)/;
const begins = (piece: string | undefined): boolean =>
  piece?.startsWith("-----BEGIN ") === true;

/**
 * A line of a key: one word, and what a programming language puts around it. The bounds keep a line
 * made of such signs alone from taking long.
 */
const BODY =
  /^[\s"'`+*#/>]{0,20}?([A-Za-z0-9+/]{1,2000}={0,2})(?:\\[nr]){0,2}[\s"'`+,;)\]\\]{0,20}$/;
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
  word.length >= 40 ||
  (word.length >= 16 &&
    /\d/.test(word) &&
    /[A-Z]/.test(word) &&
    /[a-z]/.test(word));

/**
 * Hides the lines of private keys. As many lines come out as went in, and the marks around a key stay.
 * Only what looks like a piece of a key goes: otherwise somebody could put his code between two such
 * marks, and nobody would review it.
 */
export function hidePrivateKeys(text: string, cut: Cut): string {
  if (!MARK.test(text)) return text;
  let state: "outside" | "before" | "body" = "outside";
  return text
    .split("\n")
    .map((line) => {
      const pieces = line.split(MARK);
      if (pieces.length > 1) {
        state = begins(pieces.at(-2)) ? "before" : "outside";
        return pieces
          .map((piece, at) =>
            at % 2 === 0 && (at > 0 || pieces.length > 1)
              ? withoutRuns(piece, at > 0 && at < pieces.length - 1, cut)
              : piece,
          )
          .join("");
      }
      if (state === "outside") return line;
      const word =
        line.length > LONGEST_LINE ? undefined : BODY.exec(line)?.[1];
      if (word !== undefined && isPieceOfKey(word)) {
        state = "body";
        return line.replace(word, () => cut(word));
      }
      if (word !== undefined && state === "body") {
        // The last line of a key is as short as it happens to be.
        state = "outside";
        return line.replace(word, () => cut(word));
      }
      const goesOn = NOTHING.test(line) || BEFORE_BODY.test(line);
      if (!goesOn) state = "outside";
      return line;
    })
    .join("\n");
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
    else if (end !== undefined && !begins(end) && isBody(next)) {
      out += cut(piece + next + end);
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
        (NOTHING.test(line) || BODY.test(line) || BEFORE_BODY.test(line)),
    );
