import { withClosed } from "../../collect/settings/merge.ts";
import { lastGoodSettings } from "../../collect/settings/repository/last-good.ts";
import { findCommit } from "../../git/snapshot.ts";
import type { OrderedPullRequest } from "../../replay/replay.ts";
import type { OldPullRequest } from "../../replay/set.ts";
import type { Release } from "../../reviewer/release.ts";
import type { Reviewer } from "../../reviewer/reviewer.ts";

type Ordered =
  | { readonly ok: true; readonly pullRequests: readonly OrderedPullRequest[] }
  | { readonly ok: false; readonly problems: readonly string[] };

/**
 * A replay measures the reviewer of the service, whatever an old repository wants of it. But what its
 * team closed is closed here, too: at the time of the pull request, and today, when they may have closed
 * what they had forgotten. When nobody knows what that is, the replay does not begin.
 */
export async function closeTheirFiles(
  pullRequests: readonly OldPullRequest[],
  {
    reviewer,
    release,
  }: { readonly reviewer: Reviewer; readonly release: Release },
  signal: AbortSignal,
): Promise<Ordered> {
  const ordered: OrderedPullRequest[] = [];
  const problems: string[] = [];
  for (const one of pullRequests) {
    const today = await findCommit(one.head, "HEAD", signal);
    let closed = reviewer;
    for (const commit of new Set([one.base, today ?? one.base])) {
      const settings = await lastGoodSettings(
        { ...one.head, commit },
        release,
        signal,
      );
      if (!settings.ok) {
        problems.push(
          `${one.id}: at commit ${commit.slice(0, 12)}, ${settings.problem}`,
        );
        continue;
      }
      const paths = settings.reviewers.flatMap(
        ({ definition }) => definition.closedPaths,
      );
      [closed = closed] = withClosed([closed], paths, {
        from: "settings file",
      });
    }
    ordered.push({ ...one, reviewer: closed });
  }
  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, pullRequests: ordered };
}
