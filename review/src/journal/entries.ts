import { CAUSES, MISSING, type Item } from "../flow/flow.ts";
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
 * Entries cannot be deleted, so nothing gets in that somebody may have to delete: no name of a file,
 * no code, no sentence of an agent. These patterns let through what our own programs write.
 */
const NAME = written(
  "a short name without dots and slashes",
  /^[\w-]{1,64}(?:\.\d{1,4})?$/,
);
const BRANCH = written(
  "the name of a step or of a branch",
  /^[\w-]{1,64}(?:\.[\w-]{1,64}(?:\.\d{1,4})?)?$/,
);
const RUN_NAME = written(
  "the name of a run, such as look.bugs/1",
  /^[\w-]{1,64}(?:\.[\w-]{1,64}(?:\.\d{1,4})?)?\/[1-9]\d{0,5}$/,
);
const WORDS = written("a few plain words", /^[a-z][a-z ,-]{0,79}$/);
const PERSON = written("the id of a person", /^p-[0-9a-f]{32}$/);
const HOST = written(
  "the name of a code host",
  /^(?=.{1,253}$)[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d{1,5})?$/,
);
const REPOSITORY = written(
  "the identifier of a repository",
  /^[0-9a-f-]{1,40}$/,
);
const SUBJECT = written(
  "a word and a number, such as pull-42",
  /^[a-z]{1,20}-\d{1,12}$/,
);
const VERSION = written("a hash", /^[0-9a-f]{1,64}$/);
const SHA256 = written("a hash of 64 digits", /^[0-9a-f]{64}$/);

const AMOUNT: Check<number> = {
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

type Ended<Status> = Extract<Outcome, { readonly status: Status }>;

type OfKind<Kind> = Extract<Entry, { readonly kind: Kind }>;

type ObjectOf = <T>(shape: Shape<T>) => Check<T>;

/** An object that may have more fields than we know: a later release wrote them, and they are passed over. */
function passingOver<T>(shape: Shape<T>): Check<T> {
  const known = (value: unknown): unknown =>
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).filter(([name]) => Object.hasOwn(shape, name)),
        )
      : value;
  const strict = strictly(shape);
  return {
    called: strict.called,
    holds: (value): value is T => strict.holds(known(value)),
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
    item: maybe(NAME),
    number: WHOLE_NUMBER,
  });
  const RUNS = listOf(RUN_NAME);
  const CAUSE = oneOf(CAUSES);
  const WHEN = oneOf([...CAUSES, "missing", "unsure"]);
  const LIMIT = objectOf({ microDollars: AMOUNT, timeMs: AMOUNT });

  const SPENT = {
    kept: maybe(objectOf({ record: NAME, sha256: SHA256 })),
    microDollars: maybe(AMOUNT),
  };
  const CAME = {
    ...SPENT,
    missing: maybe(listOf(oneOf(MISSING))),
    verdict: maybe(oneOf(["confirmed", "refuted", "unsure"])),
    handed: maybe(
      listOf(objectOf<Handed>({ item: NAME, about: maybe(NAME), from: RUNS })),
    ),
    left: maybe(listOf(objectOf({ item: NAME, why: WORDS }))),
    numbers: maybe(eachOf(WORDS, AMOUNT)),
  };

  const OUTCOMES: {
    readonly [Status in Outcome["status"]]: Check<Ended<Status>>;
  } = {
    ok: objectOf<Ended<"ok">>({ status: oneOf(["ok"]), ...CAME }),
    partial: objectOf<Ended<"partial">>({
      status: oneOf(["partial"]),
      cause: CAUSE,
      about: maybe(NAME),
      ...CAME,
    }),
    failed: objectOf<Ended<"failed">>({
      status: oneOf(["failed"]),
      cause: CAUSE,
      about: maybe(NAME),
      ...SPENT,
    }),
    cancelled: objectOf<Ended<"cancelled">>({
      status: oneOf(["cancelled"]),
      stop: maybe(oneOf(["not confirmed"])),
      ...SPENT,
    }),
    lost: objectOf<Ended<"lost">>({ status: oneOf(["lost"]), ...SPENT }),
  };

  const outcome = variantOf<Outcome>("status", OUTCOMES);

  const TERMS = objectOf<Terms>({
    task: NAME,
    flow: objectOf({ name: NAME, version: WHOLE_NUMBER }),
    microDollars: AMOUNT,
    atOnce: WHOLE_NUMBER,
    limits: eachOf(BRANCH, LIMIT),
    lists: eachOf(
      NAME,
      listOf(objectOf<Item>({ item: NAME, about: maybe(NAME) })),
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
      because: oneOf(["flow", "restart", ...CAUSES, "missing", "unsure"]),
      limit: LIMIT,
    }),
    ended: objectOf<OfKind<"ended">>({
      kind: oneOf(["ended"]),
      run: RUN,
      outcome,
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
      item: maybe(NAME),
      from: RUNS,
      why: oneOf(WHY_NOT),
    }),
    "too late": objectOf<OfKind<"too late">>({
      kind: oneOf(["too late"]),
      run: RUN,
    }),
    stopped: objectOf<OfKind<"stopped">>({
      kind: oneOf(["stopped"]),
      stopped: anyOf(
        objectOf({ by: oneOf(["a newer task"]) }),
        objectOf({ by: oneOf(["a person"]), person: PERSON }),
      ),
    }),
    closed: objectOf<OfKind<"closed">>({
      kind: oneOf(["closed"]),
      end: oneOf(["ok", "partial", "failed", "stopped"]),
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
/** What can be read: also what a later release wrote, as long as only fields are new in it. */
export const READABLE: Check<Entry> = formsWith(passingOver).entry;

/** What is wrong with something that is no entry. It names the field, and never what is in it. */
export function problemOf(value: unknown, check: Check<Entry> = ENTRY): string {
  const mistake = check.inside?.(value);
  return mistake === undefined
    ? `it is not ${check.called}`
    : describe(mistake);
}
