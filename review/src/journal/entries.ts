import { CAUSES, LIMITS, MISSING, type Item } from "../flow/flow.ts";
import {
  WHY_NOT,
  type Entry,
  type Handed,
  type Origin,
  type Outcome,
  type Run,
  type Terms,
} from "../flow/journal.ts";
import {
  anyOf,
  describe,
  listOf,
  maybe,
  objectOf as strictly,
  oneOf,
  WHOLE_NUMBER,
  type Check,
  type Shape,
} from "../shape/shape.ts";

function written(called: string, pattern: RegExp): Check<string> {
  return {
    called,
    holds: (value): value is string =>
      typeof value === "string" && pattern.test(value),
  };
}

/**
 * Entries cannot be deleted, so nothing gets in that somebody may have to delete: no key, no name of a
 * file, no code, no sentence of an agent. These patterns let through what our own programs write, and
 * not more: a key has capital letters, or an underscore, or letters and digits in turns.
 */
const PART = String.raw`(?:[a-z]{1,24}\d{0,4}|\d{1,4})`;
const WORD_ALONE = `[a-z]{1,24}(?:-${PART}){0,3}`;
/**
 * A finding: a letter with its number, or its identity. That is 32 hexadecimal digits, and many a key is,
 * too. So our own programs write `f-` before it, as `p-` before the id of a person.
 */
const FINDING = String.raw`(?:[a-z]\d{1,6}|f-[0-9a-f]{32})`;
/** A name of the settings, or a finding. One of its parts has a number more. */
const ONE_OF_SEVERAL = String.raw`(?:${WORD_ALONE}|${FINDING})(?:\.\d{1,4})?`;
const NAME = written(
  "a short word in small letters",
  new RegExp(`^${WORD_ALONE}$`),
);
const ITEM = written(
  "a short word in small letters, or the identity of a finding",
  new RegExp(`^${ONE_OF_SEVERAL}$`),
);
/** What a step hands on or leaves out is no word: the name of a file can be one. */
const FOUND = written(
  "a letter and a number, or the identity of a finding",
  new RegExp(String.raw`^${FINDING}(?:\.\d{1,4})?$`),
);
const BRANCH = written(
  "the name of a step or of a branch",
  new RegExp(`^${WORD_ALONE}(?:\\.${ONE_OF_SEVERAL})?$`),
);
const RUN_NAME = written(
  "the name of a run, such as look.bugs/1",
  new RegExp(`^${WORD_ALONE}(?:\\.${ONE_OF_SEVERAL})?/[1-9]\\d{0,5}$`),
);
const TASK = written(
  "the name of a task, such as T42, or played",
  /^(?:T[1-9]\d{0,9}|played)$/,
);
const RECORD = written(
  "the name of a record, such as T42-look-bugs-1",
  new RegExp(`^T[1-9]\\d{0,9}(?:-(?:${PART}|${FINDING})){1,6}$`),
);
const WORDS = written("a few plain words", /^[a-z][a-z ,-]{0,79}$/);
const PERSON = written("the id of a person", /^p-[0-9a-f]{32}$/);
const HOST = written(
  "the name of a code host",
  /^(?=.{1,253}$)[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d{1,5})?$/,
);
const REPOSITORY = written(
  "the identifier of a repository",
  /^(?:\d{1,20}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/,
);
const SUBJECT = written(
  "a word and a number, such as pull-42",
  /^[a-z]{1,20}-\d{1,12}$/,
);
const VERSION = written("a hash", /^[0-9a-f]{1,64}$/);
const SHA256 = written("a hash of 64 digits", /^[0-9a-f]{64}$/);

export const AMOUNT: Check<number> = {
  called: "a whole number, zero or more",
  holds: (value): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0,
};

function eachOf<T>(
  name: Check<string>,
  value: Check<T>,
): Check<Readonly<Record<string, T>>> {
  return {
    called: `an object whose names are each ${name.called}, and whose values are each ${value.called}`,
    holds: (given): given is Readonly<Record<string, T>> =>
      typeof given === "object" &&
      given !== null &&
      !Array.isArray(given) &&
      Object.entries(given).every(
        ([key, one]) => name.holds(key) && value.holds(one),
      ),
  };
}

/** One of several variants, told apart by the value of one field. */
function variantOf<T>(
  field: string,
  variants: Readonly<Record<string, Check<T>>>,
): Check<T> {
  const which = (value: unknown): Check<T> | undefined => {
    if (typeof value !== "object" || value === null) return undefined;
    const name = new Map<string, unknown>(Object.entries(value)).get(field);
    return typeof name === "string" && Object.hasOwn(variants, name)
      ? variants[name]
      : undefined;
  };
  return {
    called: `an object whose ${field} is one of ${Object.keys(variants).join(", ")}`,
    holds: (value): value is T => which(value)?.holds(value) ?? false,
    inside: (value) => which(value)?.inside?.(value),
  };
}

/** In characters. A thousand findings need a fifth of it. */
const MOST_OF_AN_OUTCOME = 500_000;

/** What nobody could read again in time would keep every task of the core from being opened. */
function notTooBig<T>(check: Check<T>): Check<T> {
  return {
    ...check,
    called: `${check.called}, with at most ${MOST_OF_AN_OUTCOME} characters`,
    holds: (value): value is T =>
      check.holds(value) && JSON.stringify(value).length <= MOST_OF_AN_OUTCOME,
  };
}

type Ended<Status> = Extract<Outcome, { readonly status: Status }>;

type OfKind<Kind> = Extract<Entry, { readonly kind: Kind }>;

type ObjectOf = <T>(shape: Shape<T>) => Check<T>;

/** An object of an entry, and the fields that we know of it. */
type Known = (value: object, shape: object) => void;

/** An object that may have more fields than we know: a later release wrote them, and they are passed over. */
function passingOver<T>(shape: Shape<T>, know: Known): Check<T> {
  const known = (value: unknown): unknown =>
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).filter(([name]) => Object.hasOwn(shape, name)),
        )
      : value;
  const strict = strictly(shape);
  return {
    called: strict.called,
    holds: (value): value is T => {
      const holds = strict.holds(known(value));
      if (holds && typeof value === "object" && value !== null)
        know(value, shape);
      return holds;
    },
    inside: (value) => strict.inside?.(known(value)),
  };
}

interface Forms {
  readonly entry: Check<Entry>;
  readonly outcome: Check<Outcome>;
}

function formsWith(objectOf: ObjectOf): Forms {
  const RUN = objectOf<Run>({
    step: NAME,
    item: maybe(ITEM),
    number: WHOLE_NUMBER,
  });
  const RUNS = listOf(RUN_NAME);
  const CAUSE = oneOf(CAUSES);
  const LIMITED = maybe(oneOf(LIMITS));
  const WHEN = oneOf([...CAUSES, "missing", "unsure"]);
  const LIMIT = objectOf({ microDollars: AMOUNT, timeMs: AMOUNT });

  const SPENT = {
    kept: maybe(objectOf({ record: RECORD, sha256: SHA256 })),
    microDollars: maybe(AMOUNT),
  };
  const CAME = {
    ...SPENT,
    missing: maybe(listOf(oneOf(MISSING))),
    verdict: maybe(oneOf(["confirmed", "refuted", "unsure"])),
    handed: maybe(
      listOf(objectOf<Handed>({ item: FOUND, about: maybe(NAME), from: RUNS })),
    ),
    left: maybe(listOf(objectOf({ item: FOUND, why: WORDS }))),
    numbers: maybe(eachOf(WORDS, AMOUNT)),
  };

  const OUTCOMES: {
    readonly [Status in Outcome["status"]]: Check<Ended<Status>>;
  } = {
    ok: objectOf<Ended<"ok">>({ status: oneOf(["ok"]), ...CAME }),
    partial: objectOf<Ended<"partial">>({
      status: oneOf(["partial"]),
      cause: CAUSE,
      about: LIMITED,
      ...CAME,
    }),
    failed: objectOf<Ended<"failed">>({
      status: oneOf(["failed"]),
      cause: CAUSE,
      about: LIMITED,
      ...SPENT,
    }),
    cancelled: objectOf<Ended<"cancelled">>({
      status: oneOf(["cancelled"]),
      stop: maybe(oneOf(["not confirmed"])),
      ...SPENT,
    }),
    lost: objectOf<Ended<"lost">>({
      status: oneOf(["lost"]),
      by: maybe(oneOf(["a restart"])),
      ...SPENT,
    }),
  };

  const outcome = notTooBig(variantOf<Outcome>("status", OUTCOMES));

  const TERMS = objectOf<Terms>({
    task: TASK,
    flow: objectOf({ name: NAME, version: WHOLE_NUMBER }),
    microDollars: AMOUNT,
    microDollarsADay: AMOUNT,
    timeMs: AMOUNT,
    pausesMs: listOf(AMOUNT),
    askCostMs: AMOUNT,
    atOnce: WHOLE_NUMBER,
    limits: eachOf(BRANCH, LIMIT),
    lists: eachOf(
      NAME,
      listOf(objectOf<Item>({ item: ITEM, about: maybe(NAME) })),
    ),
  });

  const ORIGIN = objectOf<Origin>({
    host: HOST,
    repository: REPOSITORY,
    subject: SUBJECT,
    version: VERSION,
    trigger: NAME,
    person: maybe(PERSON),
    team: maybe(NAME),
  });

  const ENTRIES: {
    readonly [Kind in Entry["kind"]]: Check<OfKind<Kind>>;
  } = {
    begun: objectOf<OfKind<"begun">>({
      kind: oneOf(["begun"]),
      terms: TERMS,
      origin: maybe(ORIGIN),
    }),
    planned: objectOf<OfKind<"planned">>({
      kind: oneOf(["planned"]),
      run: RUN,
      from: RUNS,
      because: oneOf([
        "flow",
        "restart",
        "another try",
        "stopped",
        ...CAUSES,
        "missing",
        "unsure",
      ]),
      limit: LIMIT,
    }),
    ended: objectOf<OfKind<"ended">>({
      kind: oneOf(["ended"]),
      run: RUN,
      outcome,
    }),
    priced: objectOf<OfKind<"priced">>({
      kind: oneOf(["priced"]),
      run: RUN,
      microDollars: maybe(AMOUNT),
    }),
    reacted: objectOf<OfKind<"reacted">>({
      kind: oneOf(["reacted"]),
      run: RUN,
      when: WHEN,
      about: maybe(NAME),
      rule: oneOf(["flow", "default"]),
      place: AMOUNT,
      do: oneOf(["repeat", "go-on", "record", "fail"]),
    }),
    "not started": objectOf<OfKind<"not started">>({
      kind: oneOf(["not started"]),
      step: NAME,
      item: maybe(ITEM),
      from: RUNS,
      why: oneOf(WHY_NOT),
      money: maybe(objectOf({ needs: AMOUNT, most: AMOUNT })),
    }),
    waits: objectOf<OfKind<"waits">>({
      kind: oneOf(["waits"]),
      next: WHOLE_NUMBER,
      pauseMs: AMOUNT,
    }),
    "another try": objectOf<OfKind<"another try">>({
      kind: oneOf(["another try"]),
      number: WHOLE_NUMBER,
    }),
    "out of time": objectOf<OfKind<"out of time">>({
      kind: oneOf(["out of time"]),
    }),
    "too late": objectOf<OfKind<"too late">>({
      kind: oneOf(["too late"]),
      run: RUN,
    }),
    stopped: objectOf<OfKind<"stopped">>({
      kind: oneOf(["stopped"]),
      stopped: anyOf(
        objectOf({ by: oneOf(["a newer task", "an update"]) }),
        objectOf({ by: oneOf(["a person"]), person: PERSON }),
      ),
    }),
    closed: objectOf<OfKind<"closed">>({
      kind: oneOf(["closed"]),
      end: oneOf(["ok", "partial", "failed", "stopped"]),
      cause: maybe(oneOf(["can pass"])),
    }),
  };

  return { entry: variantOf<Entry>("kind", ENTRIES), outcome };
}

/**
 * The form in which this release writes entries. It grows only when something changes that an older
 * release would misread: a field that is new is passed over, and a kind or a value that is new is seen.
 */
export const FORM = 1;

const WRITTEN = formsWith(strictly);
/** What may be written. */
export const ENTRY: Check<Entry> = WRITTEN.entry;
/** How a run ended, as whoever did the work says it. */
export const OUTCOME: Check<Outcome> = WRITTEN.outcome;

/**
 * Reads what may also be of a later release, as long as only fields are new in it. They are left out,
 * wherever they are: parts of an entry are written again in later ones, and what is passed over here
 * would be refused there. What comes out can always be written.
 */
export function readEntry(value: unknown): Entry | undefined {
  const known = new Map<unknown, object>();
  const { entry } = formsWith((shape) =>
    passingOver(shape, (one, of) => known.set(one, of)),
  );
  const without = (one: unknown): unknown => {
    if (Array.isArray(one)) return one.map(without);
    if (typeof one !== "object" || one === null) return one;
    const shape = known.get(one);
    return Object.fromEntries(
      Object.entries(one)
        .filter(([name]) => shape === undefined || Object.hasOwn(shape, name))
        .map(([name, field]) => [name, without(field)]),
    );
  };
  const read = entry.holds(value) ? without(value) : undefined;
  return ENTRY.holds(read) ? read : undefined;
}

/** For what cannot be read. */
export const problemInReading = (value: unknown): string =>
  problemOf(value, formsWith((shape) => passingOver(shape, () => {})).entry);

/** What is wrong with something that is no entry. It names the field, and never what is in it. */
export function problemOf(value: unknown, check: Check<Entry> = ENTRY): string {
  const mistake = check.inside?.(value);
  return mistake === undefined
    ? `it is not ${check.called}`
    : describe(mistake);
}
