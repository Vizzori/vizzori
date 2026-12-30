/** What would have caught a mistake, or decides how strictly somebody looks for one. */
export type PartOfCheck =
  | "review settings"
  | "who must review"
  | "instructions for agents"
  | "CI"
  | "checks before merge"
  | "test setup"
  | "tests";

/** Files that people read and nothing runs, whatever word is in their name. */
const NO_CODE = String.raw`(?![^/]*\.(?:md|mdx|txt|rst|adoc|html|ya?ml|json)$)`;

/**
 * In the order a message shows them. A path belongs to the first part that knows it: a test below
 * `.claude/` is for agents.
 *
 * Only the path counts. What a file does would need a look inside, and it was written by whoever
 * asks for the review. A stranger also chooses the path, so no pattern may be slow on a long one.
 */
const PARTS: readonly (readonly [PartOfCheck, readonly RegExp[]])[] = [
  ["review settings", [/^\.vizzori(?:\/|$)/i]],
  // The places where GitHub, GitLab or Bitbucket looks for it.
  [
    "who must review",
    [/^(?:(?:\.github|\.gitlab|\.bitbucket|docs)\/)?CODEOWNERS$/i],
  ],
  [
    "instructions for agents",
    [
      /(?:^|\/)(?:claude|claude\.local|agents?|agents\.override|gemini)\.md$/i,
      // In small letters these two are names of ordinary documents.
      /(?:^|\/)(?:REVIEW|SKILL)\.md$/,
      /(?:^|\/)\.(?:claude|codex|cursor|gemini|windsurf|clinerules|agents?)(?:\/|$)/i,
      /(?:^|\/)\.(?:cursorrules|windsurfrules|mcp\.json)$/i,
      /^\.github\/copilot-instructions\.md$/i,
      /^\.github\/(?:instructions|prompts|agents|skills|chatmodes)(?:\/|$)/i,
    ],
  ],
  [
    "CI",
    [
      /^\.github\/(?:workflows|actions)(?:\/|$)/i,
      /(?:^|\/)action\.ya?ml$/i,
      /\.gitlab-ci\.ya?ml$/i,
      /^\.gitlab\/ci(?:\/|$)/i,
      /^\.(?:circleci|buildkite|woodpecker)(?:\/|$)/i,
      /^\.(?:travis|drone|woodpecker|appveyor)\.ya?ml$/i,
      /^(?:appveyor|bitbucket-pipelines)\.ya?ml$/i,
      /(?:^|\/)azure-pipelines[^/]*\.ya?ml$/i,
      /(?:^|\/)Jenkinsfile[^/]*$/i,
    ],
  ],
  [
    "checks before merge",
    [
      /(?:^|\/)\.(?:husky|githooks)(?:\/|$)/i,
      /(?:^|\/)\.lintstagedrc(?:\.[^/.]+)?$/i,
      /^\.pre-commit-config\.ya?ml$/i,
      /^(?:\.config\/)?\.?lefthook\.(?:ya?ml|toml|json)$/i,
      // What a merge needs, where a program sets it from a file.
      /^\.mergify\.ya?ml$/i,
      /^\.github\/settings\.ya?ml$/i,
      // It can take a file out of the diff that people read.
      /(?:^|\/)\.gitattributes$/i,
      // The scanners.
      /^\.github\/codeql(?:\/|$)/i,
      /(?:^|\/)\.(?:semgrepignore|snyk|gitleaks\.toml|trivyignore)$/i,
      /(?:^|\/)sonar-project\.properties$/i,
      // The linters. A folder may have a configuration of its own.
      /(?:^|\/)eslint\.config\.[cm]?[jt]s$/i,
      /(?:^|\/)\.eslint(?:ignore|rc(?:\.[^/.]+)?)$/i,
      /(?:^|\/)\.oxlintrc\.jsonc?$/i,
      /(?:^|\/)\.?biome\.jsonc?$/i,
      /(?:^|\/)\.golangci\.(?:ya?ml|toml|json)$/i,
      /(?:^|\/)(?:\.?ruff\.toml|\.?pylintrc|\.flake8|\.rubocop\.yml)$/i,
    ],
  ],
  [
    "test setup",
    [
      /(?:^|\/)(?:vitest|jest|playwright|cypress|karma|ava|wdio)\.(?:config|setup|workspace|conf)\.[^/]+$/i,
      /(?:^|\/)\.(?:mocharc|nycrc|c8rc)(?:\.[^/]+)?$/i,
      /(?:^|\/)(?:pytest\.ini|tox\.ini|conftest\.py|noxfile\.py|\.coveragerc)$/i,
      /(?:^|\/)phpunit\.xml(?:\.dist)?$/i,
      /(?:^|\/)(?:\.rspec|spec_helper\.rb|rails_helper\.rb)$/i,
      /(?:^|\/)\.?codecov\.ya?ml$/i,
      /(?:^|\/)__mocks__(?:\/|$)/i,
    ],
  ],
  [
    "tests",
    [
      // `test/`, `tests/`, `Shop.Tests/`, `integration_test/`, and `androidTest/`.
      /(?:^|[/._-])tests?(?:\/|$)/i,
      /[a-z]Tests?\//,
      /(?:^|\/)(?:__tests__|__snapshots__|__fixtures__|testdata|e2e|cypress)(?:\/|$)/i,
      /\.(?:snap|feature)$/i,
      byName(String.raw`tests?\.[^/.]+`, "i"),
      byName(String.raw`tests?_[^/]+\.[^/.]+`, "i"),
      byName(String.raw`[^/]+[._-](?:tests?|specs?|unittest)\.[^/.]+`, "i"),
      // `TillTest.java`, `TestTill.java`, `TillIT.java`. The capital letter keeps `Contest` out.
      byName(String.raw`[^/]*[a-z0-9](?:Test|Tests|TestCase|Spec)\.[a-z]+`),
      byName(String.raw`[^/]*[a-z0-9]IT\.(?:java|kt|groovy|scala)`),
      byName(String.raw`Tests?[A-Z][^/]*\.[a-z]+`),
    ],
  ],
];

function byName(name: string, flags = ""): RegExp {
  return new RegExp(`(?:^|/)${NO_CODE}${name}$`, flags);
}

export function partOfCheck(path: string): PartOfCheck | undefined {
  return PARTS.find(([, patterns]) =>
    patterns.some((pattern) => pattern.test(path)),
  )?.[0];
}

export const PARTS_OF_CHECK: readonly PartOfCheck[] = PARTS.map(
  ([part]) => part,
);
