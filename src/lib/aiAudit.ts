// AI audit (pure): one row per LLM call, cache hit, validation reject or fallback. Types, PII masking, previews and
// the summary maths. The server side (recording, Langfuse) is src/lib/server/audit.ts.
import type { AiFeature } from "./aiUsage";

export const AUDIT_FEATURES = ["assistant", "helpdesk", "agent_run", "agent_draft", "quiz_gen", "summary", "insight", "attention", "expectations", "content_gaps", "review_pack", "scenario_gen"] as const;
export type AuditFeature = (typeof AUDIT_FEATURES)[number];
export const AUDIT_OUTCOMES = ["ok", "validated_reject", "fallback", "error"] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];
export const AUDIT_ROLES = ["joiner", "manager", "hr", "system"] as const;
export type AuditRole = (typeof AUDIT_ROLES)[number];

export interface AiCallRow {
  id: string;
  at: string;
  feature: AuditFeature;
  model: string | null;
  prompt_version: string;
  latency_ms: number;
  tokens_in: number;
  tokens_out: number;
  cache_hit: boolean;
  outcome: AuditOutcome;
  reject_reason: string | null;
  fallback_reason: string | null;
  run_id: string | null;
  /** A role, never a person id. */
  actor_role: AuditRole;
  input_preview: string | null;
  output_preview: string | null;
}

export const AUDIT_FEATURE_LABEL: Record<AuditFeature, string> = {
  assistant: "Assistant",
  helpdesk: "Helpdesk agent",
  agent_run: "Agent run",
  agent_draft: "Agent drafts",
  quiz_gen: "Knowledge checks & 1:1 prompts",
  summary: "2-minute summaries",
  insight: "Analyst agent",
  attention: "Attention insights",
  expectations: "Expectation check",
  content_gaps: "Content gaps",
  review_pack: "90-day review pack",
  scenario_gen: "Scenario bank (setup)",
};

/** Usage-counter feature → audit feature (agent runs pick agent_draft or insight per call). */
export const AUDIT_FEATURE_OF: Record<AiFeature, AuditFeature> = {
  assistant: "assistant",
  anonymous: "helpdesk",
  triage: "helpdesk",
  agents: "agent_draft",
  quizzes: "quiz_gen",
  review: "review_pack",
  insights: "content_gaps",
  summaries: "summary",
  expectations: "expectations",
  attention: "attention",
};

/** Bump a feature's version whenever its prompt changes, so the audit shows which prompt produced a reply. */
export const PROMPT_VERSION: Record<AuditFeature, string> = {
  assistant: "assistant@1",
  helpdesk: "helpdesk@1",
  agent_run: "agent_run@1",
  agent_draft: "agent_draft@1",
  quiz_gen: "quiz_gen@1",
  summary: "summary@1",
  insight: "insight@2", // numbers/bands check added
  attention: "attention@1",
  expectations: "expectations@1",
  content_gaps: "content_gaps@1",
  review_pack: "review_pack@1",
  scenario_gen: "scenario_gen@1",
};

export const PREVIEW_MAX = 300;
/** Anonymous question text: only this much is kept, never with an identity. */
export const ANON_PREVIEW_MAX = 120;

/**
 * Who asked, as a role only. Helpdesk (anonymous questions) is always "joiner" and agent work is "system",
 * whoever triggered it; nobody's id is ever stored. Buddies use the manager page and are logged as "manager".
 */
export function auditRole(feature: AuditFeature, personRole: string | null | undefined): AuditRole {
  if (feature === "helpdesk") return "joiner";
  if (feature === "agent_run" || feature === "agent_draft" || feature === "insight" || feature === "scenario_gen") return "system";
  if (personRole === "hr" || personRole === "manager" || personRole === "joiner") return personRole;
  if (personRole === "buddy") return "manager";
  return "system";
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const PAN = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g;
const AADHAAR = /\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/g;
const PHONE = /\+?\d[\d -]{7,16}\d/g;

/** Emails, phone numbers and PAN/Aadhaar-like numbers → [masked]. Dates and small numbers are left alone. */
export function maskPii(text: string): string {
  return text
    .replace(EMAIL, "[masked]")
    .replace(PAN, "[masked]")
    .replace(AADHAAR, "[masked]")
    .replace(PHONE, (m) => {
      const digits = m.replace(/\D/g, "").length;
      return digits >= 10 && digits <= 13 ? "[masked]" : m;
    });
}

/** A masked, single-line preview of at most `max` characters. */
export function preview(text: string | null | undefined, max = PREVIEW_MAX): string | null {
  if (!text) return null;
  const flat = maskPii(String(text).replace(/\s+/g, " ").trim());
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Helpdesk input: the question only (tags and the closest-document hint stripped), first 120 characters. */
export function anonPreview(text: string | null | undefined): string | null {
  if (!text) return null;
  const q = /<question>([\s\S]*?)<\/question>/.exec(text)?.[1] ?? text.replace(/<[^>]+>/g, " ");
  return preview(q, ANON_PREVIEW_MAX);
}

/** The value at fraction p (0–1) of the sorted list (nearest rank). */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
}

/**
 * Setup work, not app traffic: scripts that pre-build content (scenario:warm → "scenario_gen"). quiz:warm uses the
 * untracked provider and writes no rows at all. Setup calls are counted on their own and never in the live tiles.
 */
export const SETUP_FEATURES: readonly AuditFeature[] = ["scenario_gen"];
export const isSetupCall = (r: Pick<AiCallRow, "feature">) => SETUP_FEATURES.includes(r.feature);

export interface AuditSummary {
  day: string;
  /** Live app LLM calls made today (cache hits, agent-run rows and setup scripts excluded). */
  calls: number;
  /** Setup-script LLM calls today (e.g. scenario:warm) — shown apart, never as app traffic. */
  setupCalls: number;
  cacheHits: number;
  /** Cache hits ÷ (hits + calls), 0–100. */
  hitRate: number;
  rejects: number;
  rejectsByReason: { reason: string; count: number }[];
  fallbacks: number;
  fallbacksByReason: { reason: string; count: number }[];
  p50: number | null;
  p95: number | null;
}

const isCall = (r: AiCallRow) => !r.cache_hit && r.feature !== "agent_run";
const byReason = (rows: AiCallRow[], pick: (r: AiCallRow) => string | null) =>
  [...rows.reduce((m, r) => m.set(pick(r) ?? "unknown", (m.get(pick(r) ?? "unknown") ?? 0) + 1), new Map<string, number>())]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);

/** Today's tiles (real UTC day). Latency only from calls that reached the model. */
export function summariseCalls(rows: AiCallRow[], day: string): AuditSummary {
  const all = rows.filter((r) => r.at.slice(0, 10) === day);
  const counted = (r: AiCallRow) => isCall(r) && !(r.outcome === "fallback" && r.latency_ms === 0);
  const setupCalls = all.filter((r) => isSetupCall(r) && counted(r)).length;
  // Every tile below is live traffic only.
  const today = all.filter((r) => !isSetupCall(r));
  const calls = today.filter(counted);
  const hits = today.filter((r) => r.cache_hit);
  const rejects = today.filter((r) => r.outcome === "validated_reject");
  const fallbacks = today.filter((r) => r.outcome === "fallback" || r.outcome === "error");
  const lat = calls.filter((r) => r.outcome === "ok" || r.outcome === "validated_reject").map((r) => r.latency_ms);
  return {
    day,
    calls: calls.length,
    setupCalls,
    cacheHits: hits.length,
    hitRate: calls.length + hits.length ? Math.round((hits.length / (calls.length + hits.length)) * 100) : 0,
    rejects: rejects.length,
    rejectsByReason: byReason(rejects, (r) => r.reject_reason),
    fallbacks: fallbacks.length,
    fallbacksByReason: byReason(fallbacks, (r) => r.fallback_reason),
    p50: percentile(lat, 0.5),
    p95: percentile(lat, 0.95),
  };
}

/** What a failed provider call means for the audit: an expected fallback (with a short reason) or an error. */
export function classifyFailure(e: unknown): { outcome: "fallback" | "error"; reason: string } {
  const err = e as { name?: string; status?: number; message?: string; budget?: boolean };
  if (err?.budget) return { outcome: "fallback", reason: "daily limit" };
  if (err?.name === "TimeoutError" || err?.name === "AbortError" || /timed? ?out|aborted/i.test(err?.message ?? "")) return { outcome: "fallback", reason: "timeout" };
  if (err?.status === 429) return { outcome: "fallback", reason: "rate limited (429)" };
  if (err?.status) return { outcome: "error", reason: `provider ${err.status}` };
  return { outcome: "error", reason: (err?.message ?? "unknown error").slice(0, 120) };
}

// ------------------------------------------------------------------ agent run traces
export interface TraceMessage {
  run_id: string;
  from_agent: string;
  to_agent: string;
  created_at: string;
  content: { type?: string; text?: string; seq?: number; trigger?: string };
}

export type TraceStep =
  | { kind: "line"; at: string; agent: string; to: string; type: string; text: string }
  | { kind: "llm"; at: string; feature: AuditFeature; model: string | null; latency_ms: number; tokens_in: number; tokens_out: number; outcome: AuditOutcome; reason: string | null; prompt_version: string };

export interface RunTrace {
  run_id: string;
  at: string;
  duration_ms: number | null;
  outcome: AuditOutcome | null;
  summary: string | null;
  trigger: string | null;
  steps: TraceStep[];
  llm_calls: number;
  tokens: number;
}

/** Each run's board lines and LLM calls, in the order they happened (newest run first). */
export function buildRunTraces(calls: AiCallRow[], messages: TraceMessage[], max = 10): RunTrace[] {
  const ids = new Set<string>();
  for (const c of calls) if (c.feature === "agent_run" && c.run_id) ids.add(c.run_id);
  for (const m of messages) if (m.content.type === "run_start") ids.add(m.run_id);
  const runs = [...ids].map((run_id): RunTrace => {
    const row = calls.find((c) => c.feature === "agent_run" && c.run_id === run_id) ?? null;
    const lines = messages.filter((m) => m.run_id === run_id).sort((a, b) => (a.content.seq ?? 0) - (b.content.seq ?? 0));
    const llm = calls.filter((c) => c.run_id === run_id && c.feature !== "agent_run");
    const steps: TraceStep[] = [
      ...lines.map((m): TraceStep => ({ kind: "line", at: m.created_at, agent: m.from_agent, to: m.to_agent, type: m.content.type ?? "line", text: m.content.text ?? "" })),
      ...llm.map((c): TraceStep => ({ kind: "llm", at: c.at, feature: c.feature, model: c.model, latency_ms: c.latency_ms, tokens_in: c.tokens_in, tokens_out: c.tokens_out, outcome: c.outcome, reason: c.reject_reason ?? c.fallback_reason, prompt_version: c.prompt_version })),
    ].sort((a, b) => a.at.localeCompare(b.at));
    const start = lines.find((m) => m.content.type === "run_start");
    return {
      run_id,
      at: row?.at ?? start?.created_at ?? steps[0]?.at ?? "",
      duration_ms: row?.latency_ms ?? null,
      outcome: row?.outcome ?? null,
      summary: row?.output_preview ?? null,
      trigger: start?.content.trigger ?? null,
      steps,
      llm_calls: llm.length,
      tokens: llm.reduce((s, c) => s + c.tokens_in + c.tokens_out, 0),
    };
  });
  return runs.sort((a, b) => b.at.localeCompare(a.at)).slice(0, max);
}
