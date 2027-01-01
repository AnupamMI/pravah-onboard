// The one-click reasons a person can give for saying no to an agent's proposal (Not now / Undo). A small module of
// its own so the browser gets the list without outcome learning's history data. The reward rules: src/lib/learning.ts.

/** Why a person said no to a proposal (one click, optional; "Other" when they don't pick). Only "Wrong
 *  recommendation" counts against the strategy; the others are recorded but change no score. */
export const REJECT_REASONS = [
  { id: "wrong_recommendation", label: "Wrong recommendation" },
  { id: "person_unavailable", label: "Person unavailable" },
  { id: "policy_timing", label: "Policy / timing" },
  { id: "already_handled", label: "Already handled" },
  { id: "other", label: "Other" },
] as const;
export type RejectReason = (typeof REJECT_REASONS)[number]["id"];
export const REJECT_REASON_IDS = REJECT_REASONS.map((r) => r.id) as [RejectReason, ...RejectReason[]];
export const rejectLabel = (r: RejectReason) => REJECT_REASONS.find((x) => x.id === r)!.label;
export const COUNTS_NOTE = "A ‘no’ only counts against a strategy when the recommendation itself was wrong";
