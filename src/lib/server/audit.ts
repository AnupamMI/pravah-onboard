// AI audit (server): the ONE place that records LLM activity — every call through the tracked provider
// (src/lib/server/ai.ts → trackLlm), every cache hit (cacheGet), every validation reject (llmReject, src/lib/llmReject.ts) and every
// fallback. Rows go to ai_calls; with the Langfuse keys set, a Langfuse trace too.
// Fire-and-forget: rows are written after the response (Next's after()), errors are swallowed, the user waits on
// nothing here. No person id is ever written — the caller's id lives only in memory, to look up their role.
import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { after } from "next/server";
import { Langfuse } from "langfuse";
import { anonPreview, auditRole, PROMPT_VERSION, preview, type AiCallRow, type AuditFeature, type AuditOutcome } from "@/lib/aiAudit";
import { langfuseEvents } from "@/lib/langfuseTrace";
import type { ChatMessage, ChatResult, LlmProvider } from "@/lib/assistant/llm-types";
import { onReject } from "@/lib/llmReject";
import type { AgentMessage, Employee } from "@/lib/types";
import { getStore, type Store } from "./store";

// ------------------------------------------------------------------ request context (who is asking)
interface AiContext {
  /** Kept in memory only, to look up the role; never written. */
  actorId?: string | null;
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
}

/** The same provider, with audit details on every call (e.g. the run id and "agent_draft" for an agent run). */
export function withAudit(llm: LlmProvider, meta: AuditMeta): LlmProvider {
  if (!llm.available) return llm;
  return { ...llm, chat: (m, t, o) => llm.chat(m, t, { ...o, audit: { ...o?.audit, ...meta } }) };
}

// ------------------------------------------------------------------ recording
type Pending = AiCallRow & { _actorId: string | null; _store: Store };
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
  const row = recordAiCall({ feature, model: llm.model, latencyMs, tokensIn: res.usage?.in, tokensOut: res.usage?.out, outcome: "ok", runId: meta?.runId, promptVersion: meta?.promptVersion, input: lastUser(messages), output: out, at: startedAt(latencyMs) }, store);
  if (row) onReject(res, (reason) => markRejected(row as Pending, reason));
}

/** Audit a failed provider call (timeout, rate limit, budget, provider error) — the feature then falls back. */
export function recordLlmFailure(feature: AuditFeature, llm: { model: string | null }, messages: ChatMessage[], outcome: "fallback" | "error", reason: string, latencyMs: number, meta: AuditMeta | undefined, store: Store) {
  recordAiCall({ feature, model: llm.model, latencyMs, outcome, fallbackReason: reason, runId: meta?.runId, promptVersion: meta?.promptVersion, input: lastUser(messages), at: startedAt(latencyMs) }, store);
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
export function recordCacheHit(feature: AuditFeature, value: unknown, store: Store = getStore()) {
  recordAiCall({ feature, outcome: "ok", cacheHit: true, output: typeof value === "string" ? value : JSON.stringify(value) }, store);
}

/** One row per agent run (its LLM calls carry the same run_id), plus a Langfuse trace with a span per agent. */
export function recordAgentRun(input: { runId: string; startedAt: string; durationMs: number; summary: string; outcome?: AuditOutcome; error?: string | null }, store: Store = getStore()) {
  const row = recordAiCall({ feature: "agent_run", runId: input.runId, latencyMs: input.durationMs, outcome: input.outcome ?? "ok", fallbackReason: input.error ?? null, output: input.summary, at: input.startedAt }, store);
  if (row) runTraces.push({ runId: input.runId, startedAt: input.startedAt, durationMs: input.durationMs, summary: input.summary, store });
}
const runTraces: { runId: string; startedAt: string; durationMs: number; summary: string; store: Store }[] = [];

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
  return row as AiCallRow;
};

async function flush() {
  const rows = queue.splice(0);
  const again = late.splice(0);
  const runs = runTraces.splice(0);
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
  await sendToLangfuse(rows.map(strip), runs).catch((e) => console.error("langfuse:", (e as Error).message));
}

/** Tests and scripts: wait until everything queued so far is written. */
export async function flushAiAudit(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    if (running) await running;
    if (!queue.length && !late.length && !runTraces.length) return;
    scheduled = false;
    await flush();
  }
}

// ------------------------------------------------------------------ Langfuse (optional)
// Env (server only, set in Vercel): LANGFUSE_PUBLIC_KEY + LANGFUSE_SECRET_KEY turn it on; LANGFUSE_HOST (or the SDK's
// own LANGFUSE_BASEURL) picks the region, default https://cloud.langfuse.com. Keys are never logged or sent anywhere else.
// What is sent is built from the SAME stored ai_calls rows (already masked: emails, phones, ID numbers; helpdesk
// questions anonymised; a role, never a person id) — see langfuseEvents() in src/lib/langfuseTrace.ts.
export const LANGFUSE_DEFAULT_HOST = "https://cloud.langfuse.com";
export const langfuseHost = () => process.env.LANGFUSE_HOST?.trim() || process.env.LANGFUSE_BASEURL?.trim() || LANGFUSE_DEFAULT_HOST;

/** The client surface we use (lets tests capture exactly what would be sent). */
export interface LangfuseSink {
  trace(body: Record<string, unknown>): unknown;
  span(body: Record<string, unknown>): unknown;
  generation(body: Record<string, unknown>): unknown;
  flushAsync(): Promise<unknown>;
}
let lf: LangfuseSink | null | undefined;
function langfuse(): LangfuseSink | null {
  if (lf !== undefined) return lf;
  const publicKey = process.env.LANGFUSE_PUBLIC_KEY?.trim();
  const secretKey = process.env.LANGFUSE_SECRET_KEY?.trim();
  lf = publicKey && secretKey ? (new Langfuse({ publicKey, secretKey, baseUrl: langfuseHost(), flushAt: 50 }) as unknown as LangfuseSink) : null;
  return lf;
}
/** Tests only: capture what would go to Langfuse (null = off, undefined = read the env again). */
export function setLangfuseSinkForTests(sink: LangfuseSink | null | undefined) {
  lf = sink;
}

/** Is Langfuse configured? (Both keys present; never exposes them.) */
export const langfuseEnabled = () => !!(process.env.LANGFUSE_PUBLIC_KEY?.trim() && process.env.LANGFUSE_SECRET_KEY?.trim());

/**
 * Runs inside the audit flush, which runs inside Next's after() — on Vercel that is kept alive with waitUntil until it
 * settles — and ends with flushAsync(), so nothing is lost when the serverless function ends.
 */
async function sendToLangfuse(rows: AiCallRow[], runs: typeof runTraces) {
  const client = langfuse();
  if (!client || (!rows.length && !runs.length)) return;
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
  for (const e of langfuseEvents(rows, runsWithLines)) client[e.kind](e.body);
  await client.flushAsync();
}
