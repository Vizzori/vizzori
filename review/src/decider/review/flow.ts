import type { Flow } from "../../flow/flow.ts";

/** The names of the lists that a review takes from the settings. */
export const REVIEWERS = "reviewers";

/** The review of one pull request at one commit. */
export const REVIEW: Flow = {
  name: "review",
  version: 1,
  steps: [
    { id: "collect", by: "tool" },
    {
      id: "look",
      by: "agent",
      each: { list: REVIEWERS },
      settings: ["reviewers", "order"],
    },
    { id: "sort", by: "tool" },
    // What nobody verified is not shown, so money that all went into looking is spent for nothing.
    {
      id: "verify",
      by: "agent",
      each: { step: "sort" },
      keep: 3,
      judges: true,
      settings: ["verifier", "verifyShadow"],
    },
    { id: "select", by: "tool", settings: ["findingsPerPr"] },
    { id: "message", by: "publish", always: true },
  ],
};
