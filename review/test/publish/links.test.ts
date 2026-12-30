import { expect, test } from "vitest";
import { isCommitSha } from "../../src/git/commit.ts";
import { linkTexts, linksOf, type Link } from "../../src/publish/links.ts";

const at = (from: number, to = from) =>
  ({ path: "src/till.ts", side: "new", from, to }) as const;

const WORDS = {
  lines: (from: number, to: number) =>
    from === to ? `line ${from}` : `lines ${from}-${to}`,
  noLink: "no link",
};

const finding = (from: number, links: readonly Link[]) => ({
  links,
  finding: {
    place: at(from),
    alsoAt: [],
    kind: "correctness",
    severity: "high",
    confidence: "low",
    problem: { untrusted: "" },
    failure: { untrusted: "" },
    consequence: { untrusted: "" },
  } as const,
});

test("REVIEW-MESSAGE: however many links there are, the findings keep their room", () => {
  const link = `https://host.example/${"long/".repeat(150)}`;
  const many = Array.from({ length: 200 }, (_, line) =>
    finding(line + 1, [`${link}${line}`]),
  );
  // It is short, so there is still room for it.
  const last = finding(7, ["https://host.example/short#L7"]);

  const texts = linkTexts([...many, last], WORDS);
  const line = texts.join("\n");

  expect(texts).toHaveLength(201);
  expect(texts[0]).toMatch(/^\[till\.ts, line 1\]\(https:/);
  expect(texts[199]).toBe("till.ts, line 200 (no link)");
  expect(texts[200]).toMatch(/^\[till\.ts, line 7\]\(\S+short#L7\)$/);
  expect(line.length).toBeLessThan(15_000);
  // Each link is there as a whole or not at all.
  for (const [, target = ""] of line.matchAll(/\]\(([^)]*)\)/g))
    expect(target).toMatch(
      /^https:\/\/host\.example\/(?:(?:long\/){150}\d+|short#L7)$/,
    );
});

test("REVIEW-MESSAGE: a finding whose links were forgotten says so", () => {
  expect(linkTexts([finding(1, []), finding(2, [null])], WORDS)).toEqual([
    "till.ts, line 1 (no link)",
    "till.ts, line 2 (no link)",
  ]);
});

test("REVIEW-UNTRUSTED: the name of a file stands beside a link only when it can mean nothing else", () => {
  const textFor = (path: string): string | undefined => {
    const one = finding(1, ["https://host.example/a#L1"]);
    const place = { ...one.finding.place, path };
    return linkTexts(
      [{ ...one, finding: { ...one.finding, place } }],
      WORDS,
    )[0];
  };

  expect(textFor("src/my_till.ts")).toBe(
    "[my\\_till.ts, line 1](https://host.example/a#L1)",
  );
  for (const path of [
    "src/a](https://evil.example).ts",
    "src/<img>.ts",
    "src/@somebody.ts",
    "src/`a`.ts",
    "src/www.evil.example",
    "src/a b.ts",
    `src/${"long".repeat(50)}.ts`,
  ])
    expect([path, textFor(path)]).toEqual([
      path,
      "[line 1](https://host.example/a#L1)",
    ]);
});

test("REVIEW-UNTRUSTED: a name that would lead elsewhere gets no link", () => {
  const commit = "c".repeat(40);
  if (!isCommitSha(commit)) throw new Error("no name of a commit");
  const linksFor = (path: string): readonly Link[] => {
    const { finding: one } = finding(1, []);
    return linksOf(
      { ...one, place: { ...one.place, path } },
      {
        head: commit,
        change: {
          base: commit,
          leftOut: [],
          closed: { patterns: [], files: new Set(), changed: [] },
          closedInDoubt: 0,
          files: [
            {
              path,
              status: "added",
              binary: false,

              hunks: [[{ kind: "added", new: 1, text: "one();" }]],
            },
          ],
        },
        linkToLines: ({ path: file, from }) =>
          `https://host.example/${encodeURI(file)}#L${from}`,
      },
    );
  };

  expect(linksFor("src/a.ts")).toEqual(["https://host.example/src/a.ts#L1"]);
  for (const path of [
    // Git writes no such names, and somebody who builds a commit by hand can.
    "../../logout",
    "src/./a.ts",
    // Bytes that are no text. The file has another name.
    "src/\uFFFD.ts",
    `src/${"long/".repeat(300)}a.ts`,
  ])
    expect([path, linksFor(path)]).toEqual([path, [null]]);
});
