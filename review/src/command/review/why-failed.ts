import type { Outcome } from "../../record/record.ts";

type Failed = Extract<Outcome, { readonly kind: "failed" }>;

export function whyFailed({
  reason,
  detail,
}: Pick<Failed, "reason" | "detail">): string {
  return detail === "" ? REASONS[reason] : `${REASONS[reason]}\n${detail}`;
}

/** On one line. */
export const REASONS: Readonly<Record<Failed["reason"], string>> = {
  "no answer": "the model did not answer.",
  "asked too often": "the model gets too many requests.",
  "budget spent": "the money for the model is spent.",
  "pass closed": "the other side did not accept the token.",
  "request refused": "the other side refused the request.",
  "model refused": "the model refused to answer. No other model was asked.",
  "answer cut": "the answer of the model was too long and has no end.",
  "answer unreadable": "the answer of the model cannot be read.",
  "no price": "the price of the model is not known.",
  "no common commit": "the two sides have no commit in common.",
  "too large": "the change is too large to read.",
  "something broke": "something broke on the way.",
};
