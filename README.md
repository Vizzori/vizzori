# Vizzori

Reviews pull requests with a model, and says only what it could verify.

> **It reviews a branch on your computer, and nobody verifies yet what it says.** The review is being
> written from scratch, in small steps. Today `vizzori review` lets one reviewer, `bugs`, read a change
> and prints every finding it proposes. The second agent that checks them, the message in a pull
> request and the review that starts by itself are still to come. How good the findings are has not
> been measured.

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

To review a branch, go to its repository. This sends the change, and the files the reviewer opens, to
the model at the address you give, and costs money: one review stops at $3.

```bash
export VIZZORI_MODEL_URL=https://api.anthropic.com
export VIZZORI_MODEL_TOKEN=...   # your key
node <this repository>/review/src/cli.ts review --base main --head my-branch
```

Each run leaves a record in `~/.local/state/vizzori/runs`: what was read, proposed and dropped, and what
it cost. A record quotes the code under review, and nothing deletes it by itself.

## License

[MIT](LICENSE).
