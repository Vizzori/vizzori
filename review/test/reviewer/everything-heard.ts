import { startMask } from "../../src/finding/clean/keys.ts";
import { readChange } from "../../src/git/change/change.ts";
import { openSnapshot } from "../../src/git/snapshot.ts";
import type { ReviewerDefinition } from "../../src/reviewer/definition.ts";
import { checkProposals } from "../../src/think/finder/check.ts";
import { proposeFindings } from "../../src/think/finder/finder.ts";
import { verifyFindings } from "../../src/think/verifier/verify-findings.ts";
import { fakeModel, meterOf, say, type Step } from "../model/fake.ts";
import { GIT, makeRepository } from "../think/repository.ts";

const ON = "7gTq2LmZ9xWc4RbN8vKd";
const LINE = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
const edge = (word: string): string => `-----${word} RSA PRIVATE KEY-----`;

/** One of every kind of thing the mask looks for, and some it leaves alone. */
const KEYS = [
  edge("BEGIN"),
  LINE,
  edge("END"),
  `send("ghp_${ON}${ON}");`,
  `send("AKIA${ON.toUpperCase().slice(0, 16)}");`,
  `connect("postgres://app:${ON}@db.example.com/shop");`,
  'const password = "correct-horse-1";',
  'const token =\n  "correct-horse-2";',
  `const other = "${ON}${LINE}";`,
  "- uses: actions/checkout@8f4b7f84864484a7bf31766abe9204da3cbe65b3",
  'throw new Error("The password is wrong");',
  "",
].join("\n");

const LONG = Array.from(
  { length: 5_000 },
  (_, at) => `before(${at}); // ${"long ".repeat(12)}`,
);

/** So that every text of a tool has its turn: what it gives, what it cuts, and what it refuses. */
const CALLS: readonly (readonly [string, object])[] = [
  ["list_files", {}],
  ["list_files", { path: "many" }],
  ["list_files", { path: "missing" }],
  ["list_files", { path: "keys.ts" }],
  ["list_files", { path: "closed" }],
  ["list_files", { path: "../up" }],
  ["read_file", { path: "keys.ts" }],
  ["read_file", { path: "keys.ts", from_line: 4, to_line: 5 }],
  ["read_file", { path: "keys.ts", from_line: 400 }],
  ["read_file", { path: "long.ts" }],
  ["read_file", { path: "wide.txt" }],
  ["read_file", { path: "empty.ts" }],
  ["read_file", { path: "latin.txt" }],
  ["read_file", { path: "picture.png" }],
  ["read_file", { path: "huge.txt" }],
  ["read_file", { path: "many" }],
  ["read_file", { path: "link" }],
  ["read_file", { path: "other" }],
  ["read_file", { path: "missing.ts" }],
  ["read_file", { path: ".env" }],
  ["read_file", { path: "/etc/passwd" }],
  ["read_file", {}],
  ["read_file", { path: 1 }],
  ["read_file", { path: "keys.ts", more: true }],
  ["search", { pattern: "password" }],
  ["search", { pattern: "before(" }],
  ["search", { pattern: "wide" }],
  ["search", { pattern: "needle" }],
  ["search", { pattern: "nowhere", path: "closed" }],
  ["search", { pattern: "x", path: "missing" }],
  ["search", { pattern: "" }],
  ["search", { pattern: "a\nb" }],
  ["search", { pattern: "(", regex: true }],
  ["read_diff", { path: "long.ts" }],
  ["read_diff", { path: "long.ts", part: 99 }],
  ["read_diff", { path: "many/1.ts" }],
  ["read_diff", { path: ".env" }],
  ["read_diff", { path: "../up" }],
  ["no_tool", {}],
];

const calling = (calls: typeof CALLS): Step => ({
  kind: "answer",
  parts: calls.map(([tool, input]) => ({ tool, input })),
});

const LISTS = calling([["list_files", { path: "closed" }]]);
const TOO_MUCH = calling(
  Array.from({ length: 5 }, (_, at) => [
    "read_file",
    { path: "long.ts", from_line: at * 1_000 + 1 },
  ]),
);

const finding = {
  path: "keys.ts",
  side: "new",
  from_line: 7,
  to_line: 7,
  kind: "correctness",
  problem: "It is wrong.",
  failure: "It is called.",
  consequence: "It fails.",
  severity: "high",
  confidence: "high",
};
const FOUND = say(JSON.stringify({ findings: [finding], missing: [] }));
const JUDGED = say(JSON.stringify({ why: "I looked.", verdict: "confirmed" }));

/**
 * All requests of a run in which every text of ours turns up. The repository and the answers are always
 * the same, so another request means that we say something else, hide something else, or stop elsewhere.
 */
export async function everythingHeard(
  definition: ReviewerDefinition,
): Promise<readonly unknown[]> {
  const { signal } = new AbortController();
  const repository = makeRepository();
  repository.write({
    ".env": "A=1\n",
    "closed/a.pem": "one\n",
    "long.ts": `${LONG.join("\n")}\n`,
    "moved.ts": LONG.slice(0, 40).join("\n"),
    "huge.txt": `${"x\n".repeat(2_600_000)}needle\n`,
    "latin.txt": Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]),
    "picture.png": Buffer.from([0x89, 0x50, 0, 1, 2]),
    "empty.ts": "",
    ...Object.fromEntries(
      Array.from({ length: 501 }, (_, at) => [`many/${at}.ts`, "one();\n"]),
    ),
  });
  repository.link("link", "keys.ts");
  repository.submodule("other");
  const base = repository.commit();
  repository.git("mv", "moved.ts", "moved-on.ts");
  repository.write({
    ".env": "A=2\n",
    "keys.ts": KEYS,
    "wide.txt": `wide ${"w ".repeat(2_000)}\n`,
    "long.ts": `${LONG.map((line) => line.replace("before", "before(after")).join("\n")}\n`,
    "picture.png": Buffer.from([0x89, 0x50, 0, 1, 3]),
    "hidden.ts": "a\u202Eb\u200B\n",
  });
  const opened = await openSnapshot(
    { folder: repository.folder, program: GIT },
    repository.commit(),
    signal,
  );
  if (!opened.ok) throw new Error(opened.reason);
  const head = opened.snapshot;
  const { paths, closedPaths: closed, kinds, verifier } = definition;
  const got = await readChange(head, { base, paths, closed }, signal);
  if (!got.ok) throw new Error(got.reason);
  const { change } = got;
  const input = { change, head, onClosed: () => {}, mask: startMask() };

  const { run, connection } = await fakeModel([
    calling(CALLS),
    TOO_MUCH,
    LISTS,
    FOUND,
    LISTS,
    LISTS,
    JUDGED,
  ]);
  // Ample money, so that the turns end the reading and not what a text costs.
  const enough = { microDollars: 100_000_000, timeMs: 60_000 };
  const { end } = await proposeFindings(
    connection,
    { definition, ...input },
    meterOf({ ...enough, turns: 6 }),
  );
  if (end.kind !== "answered") throw new Error(JSON.stringify(end));
  const { kept } = checkProposals(end.value, { kinds, change });
  await verifyFindings(
    connection,
    { verifier, ...input },
    kept,
    meterOf({ ...enough, turns: 3 }),
  );
  if (run.stepsLeft() > 0) throw new Error("it asked less than it should");
  const heard = run.requests().map(({ body }) => body);
  const all = JSON.stringify(heard);
  for (const text of ["Nothing more will be read", "too much together"])
    if (!all.includes(text)) throw new Error(`nobody heard: ${text}`);
  return heard;
}
