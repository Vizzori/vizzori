import { Key } from "../../src/access/access.ts";
import { fetchInto } from "../../src/git/remote/fetch.ts";
import { readOutside } from "../../src/git/remote/outside.ts";
import { findGit } from "../../src/git/version/find.ts";

// A process of its own that fetches once, so that a test can kill it.
const [folder = "", url = "", from = "", name = "", key = ""] =
  process.argv.slice(2);
await fetchInto(
  {
    folder,
    program: {
      ...findGit(process.env["PATH"] ?? "", "/"),
      timeLimitMs: 60_000,
      outside: readOutside({}),
    },
  },
  { url, key: new Key(key) },
  [[from, name]],
  new AbortController().signal,
);
