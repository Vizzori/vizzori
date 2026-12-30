/**
 * Patterns of closed files mean what people know from `.gitignore`. Git itself does not match them: for
 * its own patterns `*.env` lies only in the root, `win\**` is nothing, and only the letters of English
 * have a small and a capital form. Such a pattern would close nothing, and nobody would hear of it.
 *
 * - One without a slash inside is a name in any folder, and one with a slash begins at the root.
 * - A file is closed when the pattern fits it or a folder above it.
 * - A backslash is a slash. Capital and small letters are the same.
 */
export interface Pattern {
  /** Two for `[id].ts`: a set of letters, and a name with brackets in it. Nobody knows which was meant. */
  readonly ways: readonly (readonly Step[])[];
  /** A piece of every path that fits. Most paths do not have it, and need no closer look. */
  readonly piece: string;
  /** The same for git, or nothing when git would understand something else by it. */
  readonly forGit: string | undefined;
}

type Step =
  /** One letter, or one of a set. */
  | { readonly kind: "one"; readonly fits: (letter: string) => boolean }
  /** Any number of letters without a slash. */
  | { readonly kind: "name" }
  /** Any number of letters. */
  | { readonly kind: "rest" }
  /** Any number of folders, also none. */
  | { readonly kind: "folders" };

const FOLDERS: Step = { kind: "folders" };

/** What we have no meaning for. Whoever writes such a pattern believes that it closes something. */
const NOT_UNDERSTOOD: readonly RegExp[] = [
  /^!/,
  /\p{Cc}|^\s|\s$/u,
  // `.` and `..` lead nowhere in a list of paths, and neither does a folder without a name.
  /\/\/|(?:^|\/)\.\.?(?:\/|$)/,
  /^(?:~|[a-z]:)(?:\/|$)/i,
  // For many programs it is a choice. For git, and so for us, it would be a part of a name.
  /\{[^{}]*,[^{}]*\}/,
  // A set without an end, an empty one, and one with a name such as `[:alpha:]`.
  /\[(?![^\][/]+\])/,
  /^[/*]*\/$|^$/,
];

const MOST_LETTERS = 1_000;

/** Nothing when nobody can say what it closes. */
export function patternOf(text: string): Pattern | undefined {
  const slashed = text.normalize("NFC").replaceAll("\\", "/");
  if (
    slashed.length > MOST_LETTERS ||
    NOT_UNDERSTOOD.some((one) => one.test(slashed))
  )
    return undefined;
  // What is below a folder is closed with it.
  const bare = slashed.replace(/(?:\/\*\*)*\/?$/, "");
  const atRoot = slashed.replace(/\/$/, "").includes("/");
  const body = bare.replace(/^\//, "") || "**";
  const plain = body.split(/\[[^\]]*\]|[*?/]/).map(folded);
  const ways = [false, ...(body.includes("[") ? [true] : [])];
  return {
    ways: ways.map((asName) => [
      ...(atRoot ? [] : [FOLDERS]),
      ...stepsOf(body, asName),
    ]),
    piece: plain.reduce((one, other) =>
      other.length > one.length ? other : one,
    ),
    // Git compares bytes, so a set of other letters fits more there than here.
    forGit: /^[^\u0080-\uffff[\]]*$/.test(body)
      ? `${atRoot ? "" : "**/"}${body}`
      : undefined,
  };
}

function stepsOf(body: string, asName: boolean): readonly Step[] {
  const steps: Step[] = [];
  const parts = body.matchAll(
    asName
      ? /(?<=^|\/)\*\*\/|\*\*+|\*|\?|./gsu
      : /(?<=^|\/)\*\*\/|\*\*+|\*|\?|\[[^\]]+\]|./gsu,
  );
  for (const [part] of parts) {
    if (part === "**/") steps.push(FOLDERS);
    else if (part === "*") steps.push({ kind: "name" });
    else if (part.startsWith("**")) steps.push({ kind: "rest" });
    else if (part === "?")
      steps.push({ kind: "one", fits: (letter) => letter !== "/" });
    else if (part.length > 2 && part.startsWith("["))
      steps.push({ kind: "one", fits: setOf(part.slice(1, -1)) });
    else {
      const own = folded(part);
      steps.push({ kind: "one", fits: (letter) => letter === own });
    }
  }
  return steps;
}

/** Such as `a-z_`, or `!0-9` for all others. */
function setOf(text: string): (letter: string) => boolean {
  const others = /^[!^]/.test(text);
  const ranges = [...text.slice(others ? 1 : 0).matchAll(/(.)-(.)|(.)/gsu)].map(
    ([, from, to, one = ""]) => [from ?? one, to ?? one] as const,
  );
  return (letter) =>
    letter !== "/" &&
    others !==
      [letter, letter.toLowerCase()].some((form) =>
        ranges.some(
          ([from, to]) =>
            (from <= form && form <= to) || folded(from) === letter,
        ),
      );
}

/** One form for a letter, however it is written. One that would become two stays as it is. */
const folded = (text: string): string =>
  text.replace(/./gsu, (letter) => {
    const small = letter.toLowerCase();
    return (
      [small.toUpperCase(), small].find((form) => /^.$/su.test(form)) ?? letter
    );
  });

/** Whether one of the patterns closes a path. */
export function closing(
  patterns: readonly Pattern[],
): (path: string) => boolean {
  return (path) => {
    const own = folded(path.normalize("NFC"));
    return patterns.some(
      ({ ways, piece }) =>
        own.includes(piece) && ways.some((steps) => fits(steps, own)),
    );
  };
}

/**
 * Goes through the path once, and keeps every place in the pattern where it can be. So no path takes
 * longer because somebody made it for that.
 */
function fits(steps: readonly Step[], path: string): boolean {
  let at = reached(steps, [0], true);
  for (const letter of path) {
    // A folder fits, and so everything in it does.
    if (letter === "/" && at.has(steps.length)) return true;
    const next: number[] = [];
    for (const place of at) {
      const step = steps[place];
      if (step === undefined) continue;
      if (step.kind === "one") {
        if (step.fits(letter)) next.push(place + 1);
      } else if (step.kind !== "name" || letter !== "/") next.push(place);
    }
    if (next.length === 0) return false;
    at = reached(steps, next, letter === "/");
  }
  return at.has(steps.length);
}

/** With the places behind a step that needs no letter. */
function reached(
  steps: readonly Step[],
  places: readonly number[],
  beforeName: boolean,
): ReadonlySet<number> {
  const all = new Set<number>();
  for (let place of places) {
    for (;;) {
      all.add(place);
      const kind = steps[place]?.kind;
      if (kind === undefined || kind === "one") break;
      if (kind === "folders" && !beforeName) break;
      place += 1;
    }
  }
  return all;
}
