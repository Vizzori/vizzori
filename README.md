# Vizzori

Reviews pull requests with a model, and says only what it could verify.

> **Nothing here reviews anything yet.** The review is being written from scratch, in small steps.
> The command exists and answers that the review did not happen. The tools a reviewer will use to read
> code are ready: read a file, search, and list files, all from one exact commit. So is its
> conversation with the model, with limits on turns, time and money. The first reviewer, `bugs`, proposes
> findings about a change, and plain code drops those it may not make. Nothing runs them together yet.

What it will do, and what it will not:

- It looks for bugs a change adds, and a second agent checks each one before anybody sees it. At most
  three are shown.
- It gives advice. It never approves, blocks or merges.
- A review that did not happen says so. It never looks like one that found nothing.
- It reads code and never runs it.

The [plan](https://github.com/Vizzori/docs/blob/main/research/review-plan.md) lists the steps and how
each is checked. The
[requirements](https://github.com/Vizzori/docs/tree/main/features/FEAT-1-precise-advisory-pull-request-review)
say exactly what is promised.

## What is where

| Path | What it holds |
|---|---|
| `review/` | The review program, in TypeScript |
| `review/reviewers/` | What each reviewer is told, what it may report, and its limits |
| [`docs/CODE-STYLE.md`](docs/CODE-STYLE.md) | The rules for code here |
| [`AGENTS.md`](AGENTS.md) | How to work here, for people and for agents |
| [`research/`](research/) | What we learned about AI code review in November 2026. The report is in Russian |
| `loam-reports/` | Problems we found in loam |
| `scripts/docs-checkout.sh` | Fetches the docs repository into `.loam-docs/` |

Vizzori was called plumb until 2026-12-21, and was a service written in Rust. That code is in git
history; the last revision that has it is `ec0ccfe`.

## Try it

Needs Node.js 22.23.3 or newer, and Git 2.45 or newer.

```bash
cd review
npm ci
npm run gate
node src/cli.ts --help
```

## License

[MIT](LICENSE).
