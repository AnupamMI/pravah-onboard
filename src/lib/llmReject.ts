// Marks an LLM reply as rejected by a feature's checks. Plain module (no server-only), so shared code in src/lib can
// use it; the AI audit (src/lib/server/audit.ts) registers a listener per tracked reply. Untracked replies: a no-op.
const listeners = new WeakMap<object, (reason: string) => void>();

/** Audit side: call `fn` if this reply is later rejected. */
export function onReject(res: object, fn: (reason: string) => void): void {
  listeners.set(res, fn);
}

/** The reply failed the checks: mark it in the AI audit and return an Error to throw (`throw llmReject(res, "…")`). */
export function llmReject(res: object, reason: string): Error {
  listeners.get(res)?.(reason);
  return new Error(reason);
}
