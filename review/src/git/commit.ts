declare const checked: unique symbol;

/** The full name of a commit. A branch or a short name is not one: it can mean another commit later. */
export type CommitSha = string & { readonly [checked]: "CommitSha" };

export function isCommitSha(text: string): text is CommitSha {
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(text);
}
