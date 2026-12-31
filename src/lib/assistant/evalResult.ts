// The Ask Pravah eval set's last run, OFFLINE: eval.test.ts answers the 57 questions with answerOffline (retrieval,
// partial grounding, tool routing and the rules wording) — no LLM call. It measures retrieval and routing, not the
// model's wording. The test enforces a 90% floor; this records what it printed. Update both together after a re-run.
// No live-model run is recorded: one run of 57 questions (≥ 114 calls, ~230K tokens) doesn't fit the free tier's
// daily quota for the live model without taking Ask Pravah offline for the day (docs/TESTING.md › Eval set).
export const EVAL_RESULT = { passed: 55, total: 57, measuredOn: "30 Dec 2026" } as const;
/** The one label used wherever the number appears (landing, README, docs). */
export const EVAL_LABEL = "Retrieval eval (offline, no LLM)";
export const evalPercent = (r: { passed: number; total: number } = EVAL_RESULT) => Math.round((r.passed / r.total) * 100);
