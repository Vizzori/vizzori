import { expect, test } from "vitest";
import { readHostAccess } from "../../src/host/address.ts";
import { apiOf } from "../../src/host/github.ts";

const TOKENS = {
  VIZZORI_HOST_READ_TOKEN: "reads",
  VIZZORI_HOST_WRITE_TOKEN: "writes",
};

function placeOf(host: string, link: string) {
  const read = readHostAccess(
    { ...TOKENS, VIZZORI_HOST_URL: host },
    link,
    "read",
  );
  return read.ok ? read.access.place : read.problem;
}

test.each([
  ["https://github.com", "https://api.github.com"],
  // As a person may type it.
  ["https://GitHub.com", "https://api.github.com"],
  // A company at GitHub with an address of its own.
  ["https://shop.ghe.com", "https://api.shop.ghe.com"],
  // And one with a server of its own.
  ["https://git.example.com", "https://git.example.com/api/v3"],
  ["https://ghe.com.example.com", "https://ghe.com.example.com/api/v3"],
  ["https://example.com/git", "https://example.com/git/api/v3"],
])(
  "REVIEW-MESSAGE: %s has its programming interface at %s",
  (host, address) => {
    expect(apiOf(host)).toBe(address);
  },
);

test("git fetches from the host of the environment", () => {
  expect(
    placeOf("https://github.com/", "https://github.com/shop/till/pull/3/files"),
  ).toMatchObject({
    project: "shop/till",
    number: 3,
    code: {
      url: "https://github.com/shop/till.git",
      headRef: "refs/pull/3/head",
    },
  });
  // A company may keep its GitLab in a folder of its address.
  expect(
    placeOf(
      "https://example.com/gitlab",
      "https://example.com/gitlab/a/b/c/-/merge_requests/45",
    ),
  ).toMatchObject({
    project: "a/b/c",
    number: 45,
    code: {
      url: "https://example.com/gitlab/a/b/c.git",
      headRef: "refs/merge-requests/45/head",
    },
  });
});

test.each([
  ["another scheme", "http://github.com/shop/till/pull/3"],
  ["another port", "https://github.com:444/shop/till/pull/3"],
  [
    "the host as a name before another",
    "https://github.com@example.com/a/b/pull/3",
  ],
  ["a longer name", "https://github.com.example.com/shop/till/pull/3"],
  ["no address at all", "12"],
])("%s is another host", (_name, link) => {
  expect(placeOf("https://github.com", link)).toContain("is not on");
});

test("a way out of the folder of the host is another host", () => {
  expect(
    placeOf(
      "https://example.com/gitlab",
      "https://example.com/gitlab/../other/a/-/merge_requests/1",
    ),
  ).toContain("is not on");
});

test.each(["shop/till/pull/new", "shop/till/pull/0", "shop/pull/3", ""])(
  "%s on the host is no pull request",
  (path) => {
    expect(
      placeOf("https://github.com", `https://github.com/${path}`),
    ).toContain("is no pull request");
  },
);

test("a page of a merge request is as good as its first one", () => {
  const link = "https://gitlab.com/a/b/-/merge_requests/45";

  expect(
    placeOf("https://gitlab.com", `${link}/diffs?view=inline#note_4`),
  ).toMatchObject({ project: "a/b", number: 45 });
});

test.each([
  ["VIZZORI_HOST_URL", "read"],
  ["VIZZORI_HOST_READ_TOKEN", "read"],
  ["VIZZORI_HOST_WRITE_TOKEN", "write"],
] as const)(
  "ARCH-KEYS-SPLIT: without %s nobody may %s, and the problem names it",
  (name, right) => {
    const all = { ...TOKENS, VIZZORI_HOST_URL: "https://github.com" };
    const link = "https://github.com/shop/till/pull/3";
    expect(readHostAccess(all, link, right).ok).toBe(true);

    const read = readHostAccess({ ...all, [name]: "" }, link, right);

    expect(!read.ok && read.problem).toContain(name);
  },
);
