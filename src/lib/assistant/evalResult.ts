// The Ask Pravah eval set's last measured run with the live model (docs/TESTING.md › Eval set). The offline test
// (eval.test.ts) enforces a 90% floor; this records what was actually measured. Update both together after a re-run.
export const EVAL_RESULT = { passed: 55, total: 57, measuredOn: "30 Dec 2026" } as const;
export const evalPercent = (r: { passed: number; total: number } = EVAL_RESULT) => Math.round((r.passed / r.total) * 100);
