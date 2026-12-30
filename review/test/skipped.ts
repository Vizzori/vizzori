import type { Reporter, TestCase, TestModule } from "vitest/node";

type Why = "no Postgres" | "Ctrl+C" | "Windows" | "elsewhere" | "unknown";

/** What a skipped test needs, by where it is and by what its name says. */
function whySkipped({ fullName, module }: TestCase): Why {
  if (/\(not on Windows: /.test(fullName)) return "Windows";
  if (/\(only on Windows: /.test(fullName)) return "elsewhere";
  if (/\(not where the tests were told to ignore it\)/.test(fullName))
    return "Ctrl+C";
  return /\/test\/journal\//.test(module.moduleId.replaceAll("\\", "/"))
    ? "no Postgres"
    : "unknown";
}

const WORDS: Readonly<Record<Why, string>> = {
  "no Postgres":
    "need a Postgres, so nothing is known about the journal: set VIZZORI_TEST_DATABASE_URL, see AGENTS.md",
  "Ctrl+C":
    "press Ctrl+C, which the shell told all programs to ignore: PowerShell does not",
  Windows: "need what Windows does not have",
  elsewhere: "are only for Windows",
  unknown: "were left out by hand, or do not say why",
};

/** One line about what did not run. Undefined when all did. */
export function lineAbout(skipped: readonly Why[]): string | undefined {
  if (skipped.length === 0) return undefined;
  const parts = Object.entries(WORDS).flatMap(([why, words]) => {
    const count = skipped.filter((one) => one === why).length;
    return count === 0 ? [] : [`${count} ${words}`];
  });
  return `NOT CHECKED, tests that were skipped: ${skipped.length}. ${parts.join("; ")}.`;
}

/**
 * Ends a run of the tests with what it did not look at. Without that line green looks like all of it.
 * In CI there is a database, so there a journal that nobody tested is a failure.
 */
export class SkippedReporter implements Reporter {
  onTestRunEnd(modules: readonly TestModule[]): void {
    const skipped = modules
      .flatMap((module) => [...module.children.allTests("skipped")])
      .map(whySkipped);
    const line = lineAbout(skipped);
    if (line !== undefined) process.stdout.write(`${line}\n`);
    if (process.env["CI"] !== undefined && skipped.includes("no Postgres"))
      process.exitCode = 1;
  }
}
