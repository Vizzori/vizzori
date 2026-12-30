# TypeScript in this repository

**Draft, 2026-12-27. The owner has not accepted it yet.** It covers new code only: `review/` first,
then the other folders of [decision 0023](https://github.com/Vizzori/docs/blob/main/architecture/adrs/0023-new-code-goes-into-vizzori.md).

Most rules come from [loam's code style](https://github.com/Vizzori/loam/blob/main/docs/CODE-STYLE.md),
which was written from defects loam actually had; sluice carries the same rules in Rust. The section
"Rules of the review" is new. Each rule has its reason, because a rule whose cost nobody can picture
is soon traded away.

## Limits

| Limit                                              | Number |
| -------------------------------------------------- | ------ |
| Lines in a source file, tests not counted          | 400    |
| Source files in one folder, subfolders not counted | 5      |
| Parameters of a function                           | 4      |

A limit says **when** to split, never **where**. Split where the subject already divides: another
kind of data, another phase (read, compute, write). Name each half after its subject. A name such as
`utils.ts`, `helpers.ts`, `common.ts` or `part2.ts` means the split fell where the number was.

Values that are always passed together are one value with a name.

When you split a file, carry each comment with the line it explains, and correct what it says about its
neighbours. A move is a move: `git mv`, in a commit that does nothing else, so that
`git log --follow` still reaches the history.

## Names

- Names come from the requirements: finding, verdict, run record, pass, round. One thing has one
  name everywhere, in code, tests and messages.
- No `*Service`, `*Manager`, `*Util` or `*Helper`: such a name fits anything, so everything ends up
  in it.
- Code, comments and messages are in English.

## Types

- **Data from outside is `unknown` until something has checked all of it:** a settings file, a model's
  answer, an answer of the code host, a record in a pull request, the environment. A cast at that
  point is where the compiler stops helping and nobody notices.
- **What was checked says so in its type.** `CommitSha` and `RepoPath` are not `string`. Each has one
  function that checks it, written as a type predicate (`value is CommitSha`), so nothing needs a cast.
  The linter forbids casts everywhere; `as const` is allowed.
- **A type predicate proves all it claims.** One that checks one field and promises five is a cast with
  extra steps, and the linter does not see it.
- **Variants, not optional fields.** Fields that are only ever set together are one variant of a
  union. A review that did not happen has a reason and no findings, so it is another variant, not an
  empty list.
- **A `switch` over a union names every variant,** so the gate turns red when a new one appears.
- No `any`, no `!`, no `enum`; a union of strings does the same as an `enum`.
- `readonly` wherever nothing changes the value.

## Failures

- **When a check cannot reach a verdict, it refuses.** Silence is never the way through. An answer of
  the model that cannot be read is a failure, never "no findings".
- **What is expected is a return value:** refused, not found, out of money. An exception is for what
  should not happen.
- **Callers look at a code, never at the text of a message.** The text will be reworded.
- An empty `catch` has a comment that says which absence it means. If you cannot write that sentence,
  you are swallowing something.
- **Read inside the `try` that handles the read.** One line above it, the failure gets out as something
  nobody planned for.
- Only the command decides the exit code and prints. The code below it returns values.

## Waiting

- **Every wait for something outside has a limit and can be cancelled:** a model, the code host, git.
  An `AbortSignal` goes all the way down, because a new push must stop a run at once.
- Independent waits run together, up to a named number. Where the order matters, a comment says why.
- No promise is left without somebody who sees how it ended.
- `async` that waits for nothing is no `async`.

## Modules

- **No import cycles, and no `index.ts` that re-exports.** A re-export hides who really uses what.
- Export only what another module uses.
- **When the helper you need lives in a module far heavier than itself, move the helper.** Do not import
  the weight: most import cycles loam had began like that.
- **No state at module level.** Many reviews run in one process, and none may see another's data.
  What belongs to a run is made for the run and passed on.
- **No interface with one implementation, no framework, no container for dependencies.** Plain
  functions and types. The one for a code host came together with the second host.
- Extract shared code at the third copy, not at the second. If the shared function needs a `boolean`
  to do the work of both, they are two functions.
- **A repeated literal is worse than repeated code:** one copy gets the fix, and the others look right.
- Code on two sides of a border, such as GitHub and GitLab, stays apart even when it looks alike.
- A new dependency is a decision: the pull request says what it is for and why Node.js or ten lines of
  our own do not do.

## Rules of the review

These follow from the review's requirements
([FEAT-1](https://github.com/Vizzori/docs/blob/main/features/FEAT-1-precise-advisory-pull-request-review/intent.md)).

- **Text from a pull request or a model has a type of its own,** `UntrustedText`. Only the sanitizer
  turns it into `SafeText`, and what writes to the code host takes only `SafeText`. So text that
  nobody cleaned does not compile.
- **A key has a type of its own too,** which prints as `[key]` in a log, an error and JSON. The
  environment is read in one place per process, at its start.
- **One module talks to a model, one to a code host, one to the database, one starts git, one starts
  the steps of a review.** Everything else goes through them. A step gets only the keys it needs. A
  process is started with a list of arguments, never through a shell, and with a limit on time and
  output.
- **The part that writes to the pull request imports nothing from the part that asks the model,** and
  the other way round. They share only the types of a finding and of a run record.
- **Money is an integer,** in millionths of a dollar. With fractions, sums drift, and a limit stops
  being one.
- The time comes in as a parameter where it decides something, so a test does not wait for it.
- **Tables change only by a new file in `review/tables/`,** with the next number. One that was applied
  anywhere is never edited: the program refuses a database whose file is another one.
- **What gets into the journal stays there for good.** So no name of a file, no code and no text of an
  agent goes in, only where it lies and its hash. `src/journal/entries.ts` refuses the rest.

## Tests

- **A test goes through the public door of a part, with real parts behind it:** the command, one
  process, one package. It checks what comes out, not how. Then the inside can be rewritten and the
  tests stay.
- **What is real and what is fake.** Real: git, in a temporary folder, files, and Postgres, with a
  database for each test. Fake: the model, sluice and the code host, each as a small HTTP server. The
  code under test does not know it is a test.
- A test of a single function is for logic that is hard on its own: the identity of a finding, the
  sanitizer, merging of settings, the price.
- **Each scenario of a requirement has a test, and the test names the requirement:**
  `REVIEW-FAIL-LOUD: the money ran out`.
- The test is written before the code it checks.
- No test reaches a real model or holds a real key. Measuring on real pull requests is
  `vizzori review replay`, not a test.
- Never skip or weaken a test to get green. If the requirement changed, the pull request says which.
- A move or a split changes no behaviour. A defect found on the way is fixed apart, with its own test.

## Comments

Names say what, comments say **why**: the failure a line prevents, the way that does not work. When
the behaviour moves, correct the comment. A comment that repeats the code goes.

A comment that names another module makes a claim. A false one is worse than none: it is how the next
reader stops looking.

## What holds these rules

A tool holds everything a tool can. `npm run gate` in `review/` runs them all, and CI runs the same
command.

| What                                                                                                 | Holds                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tsc`, with `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `erasableSyntaxOnly` | Types; no `enum`                                                                                                                                                                                                                                                                                      |
| `oxlint`, warnings are errors (`.oxlintrc.json`)                                                     | Lines in a file and parameters. `any`, `!`, casts, a `switch` that misses a variant, an empty `catch`, lost promises, import cycles, re-exports, `console`. Who may start a process: `src/git/` and `src/stage/` only. Who may talk to the network: `src/model/` and `src/host/` only. Who may read the environment: `src/cli.ts` only |
| `test/rules/checks.test.ts`                                                                          | Files in a folder, names that fit anything, and who may import whom, by the table in `test/rules/parts.ts`                                                                                                                                                                                            |
| `test/rules/lint.test.ts`                                                                            | The linter itself: it gets code that breaks each rule and must name the rule. So a rule cannot be switched off unnoticed                                                                                                                                                                              |
| `prettier` with default settings                                                                     | Layout. Nobody discusses it in a review                                                                                                                                                                                                                                                               |

The rest is for whoever writes and whoever reviews.

## Not worth a remark in a review

Renaming for taste. A layer "for later". Anything a tool above already holds.
