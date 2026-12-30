# Working in the vizzori repository

Vizzori reviews pull requests with a model. Its design lives in another repository,
[Vizzori/docs](https://github.com/Vizzori/docs), and wins wherever this file is silent. This
repository holds code, one folder per program. Today there is one: `review/`.

## Before you change something

- **Read the requirement.** They are in `features/FEAT-1-precise-advisory-pull-request-review/` of
  the docs. `scripts/docs-checkout.sh` puts the docs into `.loam-docs/`; never edit them there.
- **Follow the plan.** `research/review-plan.md` in the docs cuts the work into steps of about one
  pull request of up to 300 lines. Do the step you were asked for, not the next one.
- **Read [the code rules](docs/CODE-STYLE.md).** They are short, and a tool holds most of them.
- **Open questions are the owner's.** `intent.md` lists them with a default. Build the default, and
  do not answer them yourself.

## How to work

```bash
cd review
npm ci
npm run gate   # format, lint, types, build, tests: the same command CI runs
```

It needs Node.js 22.23.3 and Git 2.45, or newer ones.

The tests of the journal need a real Postgres. Without one they are skipped, and a green gate on a
laptop says nothing about them. Its last line begins with `NOT CHECKED` then, and says how many tests
were skipped and why. CI has a database, and is red without one. To have one here:

```bash
docker run -d --rm --name vizzori-test-db -e POSTGRES_PASSWORD=test-only -p 127.0.0.1:55432:5432 postgres:16-alpine
export VIZZORI_TEST_DATABASE_URL=postgres://postgres:test-only@127.0.0.1:55432/postgres
```

On Windows the gate runs, too. It skips the few tests of what is not there (a script in place of git, the
mode of a file), and each says so in its name. From PowerShell it also presses Ctrl+C; some shells, such as Git
Bash, may tell all programs to ignore that, and then these tests are skipped, too. All of it, from the root in Git Bash:

```bash
MSYS_NO_PATHCONV=1 docker run --rm --init -v "$(pwd -W):/from:ro" \
  -e VIZZORI_TEST_DATABASE_URL=postgres://postgres:test-only@host.docker.internal:55432/postgres \
  node:22.23.3-trixie-slim sh -c 'apt-get update -qq && apt-get install -yqq git procps && mkdir /to &&
  tar -C /from --exclude=node_modules --exclude=.git -c . | tar -C /to -x && cd /to/review && npm ci && npm run gate'
```

- **The test comes before the code,** goes through the public door, and names its requirement.
- **A new part of `src/`** gets a line in `review/test/rules/parts.ts`: what it may import. Without
  the line the gate is red.
- **Only `src/git/` and `src/stage/` may start processes, only one module may talk to a model, and only
  `src/journal/` to the database.**
  `.oxlintrc.json` forbids both everywhere. The module that needs it gets an exception there, for its
  own folder only.
- **Never weaken a check to get green.** A rule that is wrong is changed in a pull request of its
  own, with the reason.
- **A new dependency is a decision.** Say what it is for, and check its license.
- Requirements change only in Vizzori/docs, through a loam feature. Never run `loam vouch`:
  vouching is a person's act.

## Left over from the old service

These describe plumb, the Rust service removed on 2026-12-27. Do not follow them: the agents in
`.claude/agents/`, the skills `architecture-boundaries` and `testable-design-skeleton`, and
`docs/design/`. The owner decides whether they go. The skill `documentation-writing` still holds,
except for the old name.
