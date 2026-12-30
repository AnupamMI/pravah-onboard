// AI audit (server): the ONE place that records LLM activity — every call through the tracked provider
// (src/lib/server/ai.ts → trackLlm), every cache hit (cacheGet), every validation reject (llmReject, src/lib/llmReject.ts) and every
// fallback. Rows go to ai_calls; with the Langfuse keys set, a Langfuse trace too.
// Fire-and-forget: rows are written after the response (Next's after()), errors are swallowed, the user waits on
// nothing here. No person id is ever written — the caller's id lives only in memory, to look up their role.
import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { after } from "next/server";
import { anonPreview, auditRole, PROMPT_VERSION, preview, type AiCallRow, type AuditFeature, type AuditOutcome } from "@/lib/aiAudit";
import { langfuseEvents, type TurnForTrace } from "@/lib/langfuseTrace";
import { sendObservations } from "./tracing";
import type { ChatMessage, ChatResult, LlmProvider } from "@/lib/assistant/llm-types";
import { onReject } from "@/lib/llmReject";
import type { AgentMessage, Employee } from "@/lib/types";
import { getStore, type Store } from "./store";

// ------------------------------------------------------------------ request context (who is asking)
interface AiContext {
  /** Kept in memory only, to look up the role; never written. */
  actorId?: string | null;
  /** Groups the calls of one Ask Pravah question into one Langfuse trace (in memory only, never written). */
  traceKey?: string | null;
}
const ctx = new AsyncLocalStorage<AiContext>();

/** Run `fn` with the caller's id available to the audit (as a role only). */
export function withAiContext<T>(c: AiContext, fn: () => Promise<T>): Promise<T> {
  return ctx.run(c, fn);
}

/** Per-call audit details a feature can add (which agent step, which run). Passed through ChatOptions.audit. */
export interface AuditMeta {
  feature?: AuditFeature;
  runId?: string | null;
  promptVersion?: string;
  /** Set on a call made by the backup model because the main one was rate-limited (shown in the AI log and Langfuse). */
  modelFallback?: string;
}

/** The same provider, with audit details on every call (e.g. the run id and "agent_draft" for an agent run). */
export function withAudit(llm: LlmProvider, meta: AuditMeta): LlmProvider {
  if (!llm.available) return llm;
  return { ...llm, chat: (m, t, o) => llm.chat(m, t, { ...o, audit: { ...o?.audit, ...meta } }) };
}

// ------------------------------------------------------------------ recording
type Pending = AiCallRow & { _actorId: string | null; _store: Store; _trace?: string | null };
const queue: Pending[] = [];
/** Rows already written whose outcome changed later (a reject noticed after the flush): re-upserted. */
const late: Pending[] = [];
let scheduled = false;
/** The background flush started outside a request (tests, scripts). */
let running: Promise<void> | null = null;

/** Calls are stamped with when they started, so a run's trace lists them in order. */
const startedAt = (latencyMs: number) => new Date(Date.now() - latencyMs).toISOString();
const lastUser = (messages: ChatMessage[]) => [...messages].reverse().find((m) => m.role === "user")?.content ?? null;

export interface RecordInput {
  feature: AuditFeature;
  model?: string | null;
  latencyMs?: number;
  tokensIn?: number;
  tokensOut?: number;
  cacheHit?: boolean;
  outcome: AuditOutcome;
  rejectReason?: string | null;
  fallbackReason?: string | null;
  runId?: string | null;
  promptVersion?: string;
  input?: string | null;
  output?: string | null;
  /** When it started (default: now). */
  at?: string;
}

/** Queue one audit row. Never throws, never waits. */
export function recordAiCall(input: RecordInput, store: Store = getStore()): AiCallRow | null {
  try {
    const helpdesk = input.feature === "helpdesk";
    const row: Pending = {
      id: `aic_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
      at: input.at ?? new Date().toISOString(),
      feature: input.feature,
      model: input.model ?? null,
      prompt_version: input.promptVersion ?? PROMPT_VERSION[input.feature],
      latency_ms: Math.max(0, Math.round(input.latencyMs ?? 0)),
      tokens_in: input.tokensIn ?? 0,
      tokens_out: input.tokensOut ?? 0,
      cache_hit: !!input.cacheHit,
      outcome: input.outcome,
      reject_reason: input.rejectReason ?? null,
      fallback_reason: input.fallbackReason ?? null,
      run_id: input.runId ?? null,
      actor_role: auditRole(input.feature, null), // resolved from the context at flush time
      input_preview: helpdesk ? anonPreview(input.input) : preview(input.input),
      output_preview: preview(input.output),
      // Anonymous questions carry no identity, not even in memory.
      _actorId: helpdesk ? null : (ctx.getStore()?.actorId ?? null),
      _store: store,
      _trace: ctx.getStore()?.traceKey ?? null,
    };
    queue.push(row);
    schedule();
    return row;
  } catch (e) {
    console.error("ai audit:", (e as Error).message);
    return null;
  }
}

/** Audit a completed provider call (called by trackLlm). The result is remembered so a later reject can mark it. */
export function recordLlmResult(feature: AuditFeature, llm: { model: string | null }, messages: ChatMessage[], res: ChatResult, latencyMs: number, meta: AuditMeta | undefined, store: Store) {
  const out = res.content ?? (res.tool_calls.length ? `tool calls: ${res.tool_calls.map((t) => t.function.name).join(", ")}` : null);
  const row = recordAiCall({ feature, model: llm.model, latencyMs, tokensIn: res.usage?.in, tokensOut: res.usage?.out, outcome: "ok", fallbackReason: meta?.modelFallback ?? null, runId: meta?.runId, promptVersion: meta?.promptVersion, input: lastUser(messages), output: out, at: startedAt(latencyMs) }, store);
  if (row) onReject(res, (reason) => markRejected(row as Pending, reason));
}

/** Audit a failed provider call (timeout, rate limit, budget, provider error) — the feature then falls back. */
export function recordLlmFailure(feature: AuditFeature, llm: { model: string | null }, messages: ChatMessage[], outcome: "fallback" | "error", reason: string, latencyMs: number, meta: AuditMeta | undefined, store: Store) {
  recordAiCall({ feature, model: llm.model, latencyMs, outcome, fallbackReason: meta?.modelFallback ? `${reason} (${meta.modelFallback})` : reason, runId: meta?.runId, promptVersion: meta?.promptVersion, input: lastUser(messages), at: startedAt(latencyMs) }, store);
}

/** A tracked reply failed the feature's checks (src/lib/llmReject.ts): mark its row as a validation reject. */
function markRejected(row: Pending, reason: string) {
  if (row.outcome !== "ok") return;
  row.outcome = "validated_reject";
  row.reject_reason = reason.slice(0, 200);
  row.fallback_reason = "rules";
  if (!queue.includes(row)) {
    late.push(row);
    schedule();
  }
}

/** A cached reply was served: no model call. */
export function recordCacheHit(feature: AuditFeature, value: unknown, store: Store = getStore(), model: string | null = null) {
  recordAiCall({ feature, model, outcome: "ok", cacheHit: true, output: typeof value === "string" ? value : JSON.stringify(value) }, store);
}

/** One row per agent run (its LLM calls carry the same run_id), plus a Langfuse trace with a span per agent. */
export function recordAgentRun(input: { runId: string; startedAt: string; durationMs: number; summary: string; outcome?: AuditOutcome; error?: string | null }, store: Store = getStore()) {
  const row = recordAiCall({ feature: "agent_run", runId: input.runId, latencyMs: input.durationMs, outcome: input.outcome ?? "ok", fallbackReason: input.error ?? null, output: input.summary, at: input.startedAt }, store);
  if (row) runTraces.push({ runId: input.runId, startedAt: input.startedAt, durationMs: input.durationMs, summary: input.summary, store });
}
const runTraces: { runId: string; startedAt: string; durationMs: number; summary: string; store: Store }[] = [];

/** One Ask Pravah question: its final (masked) answer and how it was produced. Its calls share the context's traceKey. */
export interface AssistantTurn {
  traceKey: string;
  at: string;
  question: string;
  answer: string;
  mode: "ai" | "offline" | "rules";
  reason?: string | null;
  cached?: boolean;
}
const turns: (AssistantTurn & { store: Store })[] = [];
/** Calls of a question whose answer isn't recorded yet (kept for Langfuse grouping only — ai_calls is written at once). */
let held: { row: AiCallRow; trace: string; since: number }[] = [];
const HOLD_MS = 60_000;

/** Record the end of one Ask Pravah question (the route calls it with the reply). Never throws. */
export function recordAssistantTurn(t: Omit<AssistantTurn, "at" | "question" | "answer"> & { question: string; answer: string }, store: Store = getStore()) {
  try {
    turns.push({ ...t, at: new Date().toISOString(), question: preview(t.question) ?? "", answer: preview(t.answer, 1000) ?? "", store });
    schedule();
  } catch (e) {
    console.error("ai audit:", (e as Error).message);
  }
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  const job = async () => {
    // Let the caller finish its synchronous checks first (a reject right after the call lands in the same row).
    await new Promise((r) => setTimeout(r, 0));
    scheduled = false;
    await flush();
  };
  try {
    // In a request: after the response is sent. Outside one (scripts, tests) after() throws → right away, in the background.
    after(job);
  } catch {
    running = job().catch(() => undefined);
  }
}

async function roleOf(store: Store, id: string | null, cache: Map<string, string | null>): Promise<string | null> {
  if (!id) return null;
  if (!cache.has(id)) cache.set(id, (await store.get<Employee>("employees", id).catch(() => null))?.role ?? null);
  return cache.get(id) ?? null;
}

const strip = (p: Pending): AiCallRow => {
  const row: Partial<Pending> = { ...p };
  delete row._actorId;
  delete row._store;
  delete row._trace;
  return row as AiCallRow;
};

async function flush() {
  const rows = queue.splice(0);
  const again = late.splice(0);
  const runs = runTraces.splice(0);
  const doneTurns = turns.splice(0);
  const roles = new Map<string, string | null>();
  for (const r of rows) {
    try {
      r.actor_role = auditRole(r.feature, await roleOf(r._store, r._actorId, roles));
    } catch {
      /* keep the default */
    }
    r._actorId = null; // done with it
  }
  const stores = new Set([...rows, ...again].map((r) => r._store));
  for (const store of stores) {
    try {
      const mine = rows.filter((r) => r._store === store).map(strip);
      if (mine.length) await store.insert("ai_calls", mine as unknown as Record<string, unknown>[]);
      for (const r of again.filter((x) => x._store === store)) await store.upsert("ai_calls", strip(r) as unknown as Record<string, unknown>);
    } catch (e) {
      console.error("ai audit:", (e as Error).message);
    }
  }
  // The status row goes to the store these calls came from (one store per process in practice).
  // Ask Pravah: a question's calls wait for its answer, then go as ONE trace; a call whose answer never comes
  // (after HOLD_MS) is sent on its own.
  const now = Date.now();
  const pool = [...held, ...rows.filter((r) => r._trace).map((r) => ({ row: strip(r), trace: r._trace!, since: now }))];
  const keys = new Set(doneTurns.map((t) => t.traceKey));
  const withCalls: TurnForTrace[] = doneTurns.map((t) => ({ traceKey: t.traceKey, at: t.at, question: t.question, answer: t.answer, mode: t.mode, reason: t.reason, cached: t.cached, calls: pool.filter((h) => h.trace === t.traceKey).map((h) => h.row) }));
  held = pool.filter((h) => !keys.has(h.trace) && now - h.since < HOLD_MS);
  const expired = pool.filter((h) => !keys.has(h.trace) && now - h.since >= HOLD_MS).map((h) => h.row);
  const loose = [...rows.filter((r) => !r._trace).map(strip), ...expired];
  const target = [...stores][0] ?? runs[0]?.store ?? doneTurns[0]?.store;
  await sendToLangfuse(loose, runs, withCalls, target).catch((e) => console.error("langfuse:", (e as Error).message));
}

/** Tests and scripts: wait until everything queued so far is written. */
export async function flushAiAudit(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    if (running) await running;
    if (!queue.length && !late.length && !runTraces.length && !turns.length) return;
    scheduled = false;
    await flush();
  }
}

// ------------------------------------------------------------------ Langfuse (optional) — see ./tracing.ts
export { LANGFUSE_DEFAULT_HOST, langfuseEnabled, langfuseHost, setTraceSinkForTests, type TraceSink } from "./tracing";

/**
 * Runs inside the audit flush, which runs inside Next's after() — on Vercel that is kept alive with waitUntil until it
 * settles — and ends with the span processor's forceFlush(), so nothing is lost when the serverless function ends.
 */
async function sendToLangfuse(rows: AiCallRow[], runs: typeof runTraces, asked: TurnForTrace[], store: Store | undefined) {
  if (!store || (!rows.length && !runs.length && !asked.length)) return;
  const runsWithLines = await Promise.all(
    runs.map(async (run) => ({
      runId: run.runId,
      startedAt: run.startedAt,
      durationMs: run.durationMs,
      summary: run.summary,
      lines: (await run.store.all<AgentMessage>("agent_messages").catch(() => [] as AgentMessage[])).filter((m) => m.run_id === run.runId),
      // The run's calls as stored (already flushed above, with late validation rejects applied).
      calls: (await run.store.all<AiCallRow>("ai_calls").catch(() => [] as AiCallRow[])).filter((c) => c.run_id === run.runId),
    })),
  );
  await sendObservations(store, langfuseEvents(rows, runsWithLines, asked));
}
