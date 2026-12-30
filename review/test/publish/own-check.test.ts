import { expect, test } from "vitest";
import {
  partOfCheck,
  type PartOfCheck,
} from "../../src/publish/own-check/parts.ts";

const PATHS: Readonly<Record<PartOfCheck, readonly string[]>> = {
  "review settings": [
    ".vizzori/review.yaml",
    ".vizzori/notes/team.md",
    // A link in place of the folder.
    ".vizzori",
    ".Vizzori/review.yaml",
  ],
  "who must review": [
    "CODEOWNERS",
    ".github/CODEOWNERS",
    ".gitlab/CODEOWNERS",
    "docs/CODEOWNERS",
    ".bitbucket/CODEOWNERS",
  ],
  "instructions for agents": [
    "CLAUDE.md",
    "packages/till/claude.md",
    "AGENTS.md",
    "GEMINI.md",
    "REVIEW.md",
    ".claude/settings.json",
    "packages/till/.claude/agents/a.test.ts",
    ".cursor/rules/a.mdc",
    ".cursorrules",
    ".mcp.json",
    ".github/copilot-instructions.md",
    ".github/instructions/ts.instructions.md",
  ],
  CI: [
    ".github/workflows/test.yml",
    ".github/actions/setup/index.js",
    "ci/setup/action.yml",
    ".gitlab-ci.yml",
    "ci/build.gitlab-ci.yml",
    ".gitlab/ci/test.yml",
    ".circleci/config.yml",
    "Jenkinsfile",
    "deploy/Jenkinsfile.release",
    "azure-pipelines.yml",
    "bitbucket-pipelines.yml",
  ],
  "checks before merge": [
    ".husky/pre-commit",
    "packages/till/.husky/pre-push",
    ".githooks/pre-commit",
    ".lintstagedrc",
    "packages/till/.lintstagedrc.mjs",
    ".mergify.yml",
    ".github/settings.yml",
    ".github/codeql/config.yml",
    ".semgrepignore",
    ".snyk",
    ".gitleaks.toml",
    ".trivyignore",
    ".gitattributes",
    "src/.gitattributes",
    ".pre-commit-config.yaml",
    "lefthook.yml",
    ".lefthook.yaml",
    ".config/lefthook.yml",
    "sonar-project.properties",
    "packages/till/sonar-project.properties",
    "eslint.config.js",
    "packages/till/eslint.config.mts",
    ".eslintrc.json",
    ".eslintignore",
    "review/.oxlintrc.json",
    "biome.jsonc",
    ".golangci.yml",
    "ruff.toml",
    ".pylintrc",
    ".flake8",
    ".rubocop.yml",
  ],
  "test setup": [
    "vitest.config.ts",
    "packages/till/jest.config.js",
    "playwright.config.ts",
    "pytest.ini",
    "tests/conftest.py",
    "__mocks__/fs.js",
    ".mocharc.json",
    "phpunit.xml.dist",
  ],
  tests: [
    "test/till.ts",
    "packages/till/tests/a/b.json",
    "src/__tests__/till.js",
    "src/__snapshots__/till.snap",
    "e2e/pay.ts",
    "src/test/java/shop/Till.java",
    "spec/till_spec.rb",
    "pkg/testdata/a.golden",
    "src/till.test.ts",
    "src/till.spec.tsx",
    "till_test.go",
    "till_unittest.cc",
    "till-test.js",
    "test_till.py",
    "tests.py",
    "shop/TillTest.java",
    "shop/TillTests.cs",
    "shop/TestTill.java",
    "shop/TillIT.java",
    "shop/TillSpec.scala",
    "features/pay.feature",
  ],
};

test("REVIEW-CHECK-CHANGED: a file is known by its path", () => {
  for (const [part, paths] of Object.entries(PATHS))
    expect(paths.map((path) => [path, partOfCheck(path)])).toEqual(
      paths.map((path) => [path, part]),
    );
});

test("REVIEW-CHECK-CHANGED: a stranger cannot make it slow with a long path", () => {
  const long = [
    "-test",
    "test_",
    "/.github",
    "Test",
    "claude.",
    "/",
    "/.husky",
    "/.lintstagedrc.",
  ].map((piece) => `${piece.repeat(50_000)}!`);
  const before = process.cpuUsage();

  for (const path of long) partOfCheck(path);

  // The work and not the clock: that one goes on while other programs have the processor.
  expect(process.cpuUsage(before).user).toBeLessThan(1_000_000);
});

test("REVIEW-CHECK-CHANGED: a name that only resembles one means nothing", () => {
  for (const path of [
    "src/contest.ts",
    "src/latest.json",
    "src/attestation/sign.ts",
    "Contest.java",
    "src/Latest.kt",
    "src/transIT.ts",
    "docs/claude.md.txt",
    "docs/our-agents.md",
    "docs/review.md",
    "features/FEAT-1/specs/till/arch.spec.md",
    "api/openapi.spec.yaml",
    "src/spec.ts/a.ts",
    "src/vizzori/review.yaml",
    "docs/.vizzori/review.yaml",
    "src/github/workflows/a.ts",
    "src/testing.ts",
    "src/action.ts",
    "src/CODEOWNERS",
    "docs/CODEOWNERS.md",
    "docs/eslint.config.md",
    "src/husky/run.ts",
    "src/lefthook.ts",
    "lefthook-local.yml",
    "renovate.json",
    ".github/dependabot.yml",
    "src/settings.yml",
    "src/codeql/run.ts",
    "docs/gitleaks.toml",
    "src/a.gitattributes",
  ])
    expect([path, partOfCheck(path)]).toEqual([path, undefined]);
});
