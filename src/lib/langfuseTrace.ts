// What the app sends to Langfuse, as plain data (pure — tested in langfuse.test.ts). Built ONLY from stored ai_calls
// rows and board lines, so it carries exactly the ai_calls masking: previews with emails, phone numbers and ID numbers
// masked (src/lib/aiAudit.ts maskPii), helpdesk questions anonymised, a role (joiner / manager / hr / system) and never
// a person id. Names match the AI Control Room: a run is the "Coordinator" trace with a span per agent (Risk, Journey,
// Follow-up, Analyst, Helpdesk); each agent's AI call is a generation inside its agent's span. Helpdesk answers and
// Ask Pravah answers are their own traces.
import { AUDIT_FEATURE_LABEL, isSetupCall, preview, type AiCallRow, type AuditFeature } from "./aiAudit";
import { NODE_META } from "./controlRoom";

/**
 * One Langfuse observation (OpenTelemetry span), as plain data. Parents come before children. A root observation
 * carries the trace's name, tags and metadata (`trace`); input/output live on observations — trace-level input/output
 * is deprecated in Langfuse v4+, so a trace shows its root observation's.
 */
export interface LangfuseObservation {
  /** Local key (an ai_calls id, a run id, "<run>:<agent>"); Langfuse assigns its own span ids. */
  id: string;
  parentId: string | null;
  asType: "span" | "agent" | "generation";
  name: string;
  startTime: Date;
  endTime: Date;
  attributes: {
    input?: unknown;
    output?: unknown;
    metadata?: Record<string, unknown>;
    level?: "DEBUG" | "DEFAULT" | "WARNING" | "ERROR";
    statusMessage?: string;
    model?: string;
    usageDetails?: Record<string, number>;
  };
  trace?: { name: string; tags: string[]; metadata: Record<string, unknown> };
}
export interface RunForTrace {
  runId: string;
  startedAt: string;
  durationMs: number;
  summary: string;
  /** Board lines of this run (agent_messages). */
  lines: { from_agent: string; created_at: string; content: { text?: string; type?: string; seq?: number } }[];
  /** This run's ai_calls rows (stored, masked). */
  calls: AiCallRow[];
}

/** One Ask Pravah question: its calls (stored, masked rows, in order) and the final masked answer. */
export interface TurnForTrace {
  traceKey: string;
  at: string;
  question: string;
  answer: string;
  mode: "ai" | "offline" | "rules";
  reason?: string | null;
  cached?: boolean;
  calls: AiCallRow[];
}

export const COORDINATOR = "Coordinator";
const AGENT_NAME: Record<string, string> = Object.fromEntries(NODE_META.map((m) => [m.key, m.label]));
/** Which agent makes each kind of AI call inside a run. */
export const AGENT_OF_FEATURE: Partial<Record<AuditFeature, string>> = { agent_draft: "nudge", insight: "insight" };
/** Trace names for calls outside a run (Control Room / app names). */
export function traceName(feature: AuditFeature): string {
  if (feature === "helpdesk") return AGENT_NAME.triage; // "Helpdesk"
  if (feature === "assistant") return "Ask Pravah";
  return AUDIT_FEATURE_LABEL[feature];
}
/** Agents that take part in every run, in board order. */
export const RUN_AGENTS = ["risk", "journey", "nudge"] as const;
export const agentSpanId = (runId: string, agent: string) => `${runId}:${agent}`;

/** The metadata on every AI call: model, latency, tokens, cache hit, fallback and the validation result. */
export function callMetadata(r: AiCallRow) {
  return {
    feature: r.feature,
    model: r.model,
    latency_ms: r.latency_ms,
    tokens_in: r.tokens_in,
    tokens_out: r.tokens_out,
    cache_hit: r.cache_hit,
    fallback: r.outcome === "fallback" || r.outcome === "error" ? (r.fallback_reason ?? "unknown") : r.outcome === "validated_reject" ? "rules" : null,
    ...(r.outcome === "ok" && r.fallback_reason?.startsWith("backup model") ? { model_fallback: r.fallback_reason } : {}),
    validation: r.cache_hit ? "cached reply" : r.outcome === "validated_reject" ? `rejected: ${r.reject_reason ?? "failed the checks"}` : r.outcome === "ok" ? "passed" : "no reply",
    outcome: r.outcome,
    actor_role: r.actor_role,
    prompt_version: r.prompt_version,
    setup: isSetupCall(r),
  };
}

function generation(r: AiCallRow, parentId: string): LangfuseObservation {
  const start = new Date(r.at);
  return {
    id: r.id,
    parentId,
    asType: "generation",
    name: AUDIT_FEATURE_LABEL[r.feature],
    startTime: start,
    endTime: new Date(start.getTime() + r.latency_ms),
    attributes: {
      input: r.input_preview,
      output: r.output_preview,
      ...(r.model ? { model: r.model } : {}),
      usageDetails: { input: r.tokens_in, output: r.tokens_out },
      level: r.outcome === "ok" ? "DEFAULT" : r.outcome === "error" ? "ERROR" : "WARNING",
      ...((r.reject_reason ?? r.fallback_reason) ? { statusMessage: (r.reject_reason ?? r.fallback_reason)! } : {}),
      metadata: callMetadata(r),
    },
  };
}

const tags = (r: AiCallRow) => [r.feature, r.outcome, r.actor_role, ...(r.cache_hit ? ["cache_hit"] : []), ...(isSetupCall(r) ? ["setup"] : [])];
export const traceRootId = (id: string) => `${id}:trace`;

/** rows: calls flushed now that aren't part of an agent run. runs: agent runs that just ended, with their lines + calls. */
export function langfuseEvents(rows: AiCallRow[], runs: RunForTrace[], turns: TurnForTrace[] = []): LangfuseObservation[] {
  const out: LangfuseObservation[] = [];
  // Ask Pravah: ONE trace per question — root span "Ask Pravah" (question in, final masked answer out) → the model
  // calls in order (a tool-call step, then the answer). A failed call is a span with its reason, never an empty
  // generation; an answer from the rules fallback is an "Offline fallback" span with the answer and a "fallback" tag.
  for (const t of turns) {
    const calls = [...t.calls].sort((a, b) => a.at.localeCompare(b.at));
    const rootId = traceRootId(t.traceKey);
    const start = new Date(calls[0]?.at ?? t.at);
    const end = new Date(Math.max(Date.parse(t.at), ...calls.map((c) => Date.parse(c.at) + c.latency_ms)));
    const role = calls[0]?.actor_role ?? "joiner";
    const fallback = t.mode === "offline";
    out.push({
      id: rootId,
      parentId: null,
      asType: "span",
      name: traceName("assistant"),
      startTime: start,
      endTime: end,
      attributes: { input: t.question, output: t.answer, metadata: { mode: t.mode, cached: !!t.cached, model_calls: calls.filter((c) => !c.cache_hit).length, models: [...new Set(calls.map((c) => c.model).filter(Boolean))].join(", ") || null, ...(t.reason ? { fallback_reason: t.reason } : {}) } },
      trace: { name: traceName("assistant"), tags: ["assistant", role, t.mode === "rules" ? "rules" : fallback ? "fallback" : "ai", ...(t.cached ? ["cache_hit"] : [])], metadata: { actor_role: role, mode: t.mode } },
    });
    const okCalls = calls.filter((c) => c.outcome === "ok" || c.outcome === "validated_reject");
    const last = okCalls[okCalls.length - 1];
    for (const c of calls) {
      if (c.outcome === "fallback" || c.outcome === "error") {
        const s0 = new Date(c.at);
        out.push({ id: c.id, parentId: rootId, asType: "span", name: "Assistant call failed", startTime: s0, endTime: new Date(s0.getTime() + c.latency_ms), attributes: { level: c.outcome === "error" ? "ERROR" : "WARNING", statusMessage: c.fallback_reason ?? "failed", metadata: callMetadata(c) } });
        continue;
      }
      const g = generation(c, rootId);
      // The final model step carries the final (masked) answer; a tool-call step keeps "tool calls: …".
      if (c === last && !fallback && !/^tool calls: /.test(c.output_preview ?? "")) g.attributes.output = t.answer;
      g.name = /^tool calls: /.test(c.output_preview ?? "") ? "Assistant · tool call" : c.cache_hit ? "Assistant · cached answer" : "Assistant · answer";
      out.push(g);
    }
    if (fallback) {
      out.push({ id: `${t.traceKey}:fallback`, parentId: rootId, asType: "span", name: "Offline fallback", startTime: new Date(t.at), endTime: new Date(t.at), attributes: { output: t.answer, level: "WARNING", statusMessage: t.reason ?? "AI offline", metadata: { fallback: t.reason ?? "AI offline" } } });
    }
  }
  for (const r of rows) {
    if (r.feature === "agent_run" || r.run_id) continue; // sent with its run
    const start = new Date(r.at);
    // Root observation (the trace's input/output) → the AI call as a generation inside it.
    out.push({
      id: traceRootId(r.id),
      parentId: null,
      asType: "span",
      name: traceName(r.feature),
      startTime: start,
      endTime: new Date(start.getTime() + r.latency_ms),
      attributes: { input: r.input_preview, output: r.output_preview, metadata: { feature: r.feature, actor_role: r.actor_role } },
      trace: { name: traceName(r.feature), tags: tags(r), metadata: callMetadata(r) },
    });
    out.push(generation(r, traceRootId(r.id)));
  }
  for (const run of runs) {
    const lines = [...run.lines].sort((a, b) => Number(a.content.seq ?? 0) - Number(b.content.seq ?? 0));
    const calls = run.calls.filter((c) => c.feature !== "agent_run");
    const start = new Date(run.startedAt);
    const meta = { run_id: run.runId, duration_ms: run.durationMs, actor_role: "system", ai_calls: calls.length };
    out.push({
      id: run.runId,
      parentId: null,
      asType: "agent",
      name: COORDINATOR,
      startTime: start,
      endTime: new Date(start.getTime() + Math.max(0, run.durationMs)),
      attributes: { output: preview(run.summary), metadata: meta },
      trace: { name: COORDINATOR, tags: ["agent_run"], metadata: meta },
    });
    // One span per agent that spoke or made an AI call, from its first to its last moment in the run.
    // Risk, Journey and Follow-up take part in every run (a quiet one says "nothing new"); others when they spoke or called.
    const agents = [...new Set([...RUN_AGENTS, ...lines.map((l) => l.from_agent), ...calls.map((c) => AGENT_OF_FEATURE[c.feature]).filter((a): a is string => !!a)])].filter((a) => a !== "coordinator" && a !== "queue");
    for (const a of agents) {
      const mine = lines.filter((l) => l.from_agent === a);
      const myCalls = calls.filter((c) => AGENT_OF_FEATURE[c.feature] === a);
      const times = [...mine.map((l) => Date.parse(l.created_at)), ...myCalls.flatMap((c) => [Date.parse(c.at), Date.parse(c.at) + c.latency_ms])].filter(Number.isFinite);
      out.push({
        id: agentSpanId(run.runId, a),
        parentId: run.runId,
        asType: "agent",
        name: AGENT_NAME[a] ?? a,
        startTime: new Date(times.length ? Math.min(...times) : start.getTime()),
        endTime: new Date(times.length ? Math.max(...times) : start.getTime()),
        attributes: { output: mine.map((l) => preview(String(l.content.text ?? l.content.type ?? ""))).join("\n") || "nothing new", metadata: { agent: a, ai_calls: myCalls.length, lines: mine.length } },
      });
    }
    for (const c of calls) {
      const a = AGENT_OF_FEATURE[c.feature];
      out.push(generation(c, a && agents.includes(a) ? agentSpanId(run.runId, a) : run.runId));
    }
  }
  return out;
}

// ------------------------------------------------------------------ export status (honest: "on" only after a success)
/** What the Control Room says about tracing. on = the LAST export to Langfuse succeeded; error = it failed (masked why). */
export interface TracingStatus {
  state: "off" | "pending" | "on" | "error";
  reason: string | null;
  at: string | null;
}
/** An export error as HR may see it: no keys, no auth header, no credentials in URLs; one short line. */
export function maskTracingReason(raw: string): string {
  return raw
    .replace(/\b(?:pk|sk)-lf-[A-Za-z0-9-]+/g, "[key]")
    .replace(/\b(Basic|Bearer)\s+[A-Za-z0-9+/=._-]+/gi, "$1 [masked]")
    .replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, "//[masked]@")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}
export function tracingStatusText(s: TracingStatus | null): string {
  if (!s) return "Tracing: …";
  if (s.state === "off") return "Tracing: off (local log only)";
  if (s.state === "pending") return "Tracing: Langfuse set up · no export yet";
  if (s.state === "on") return "Tracing: Langfuse on";
  return `Tracing: error${s.reason ? ` — ${s.reason}` : ""}`;
}
