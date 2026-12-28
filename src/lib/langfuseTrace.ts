// What the app sends to Langfuse, as plain data (pure — tested in langfuse.test.ts). Built ONLY from stored ai_calls
// rows and board lines, so it carries exactly the ai_calls masking: previews with emails, phone numbers and ID numbers
// masked (src/lib/aiAudit.ts maskPii), helpdesk questions anonymised, a role (joiner / manager / hr / system) and never
// a person id. Names match the AI Control Room: a run is the "Coordinator" trace with a span per agent (Risk, Journey,
// Follow-up, Analyst, Helpdesk); each agent's AI call is a generation inside its agent's span. Helpdesk answers and
// Ask Pravah answers are their own traces.
import { AUDIT_FEATURE_LABEL, isSetupCall, preview, type AiCallRow, type AuditFeature } from "./aiAudit";
import { NODE_META } from "./controlRoom";

export type LangfuseEvent = { kind: "trace" | "span" | "generation"; body: Record<string, unknown> };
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
    validation: r.cache_hit ? "cached reply" : r.outcome === "validated_reject" ? `rejected: ${r.reject_reason ?? "failed the checks"}` : r.outcome === "ok" ? "passed" : "no reply",
    outcome: r.outcome,
    actor_role: r.actor_role,
    prompt_version: r.prompt_version,
    setup: isSetupCall(r),
  };
}

function generation(r: AiCallRow, traceId: string, parentObservationId?: string): LangfuseEvent {
  const start = new Date(r.at);
  return {
    kind: "generation",
    body: {
      id: r.id,
      traceId,
      ...(parentObservationId ? { parentObservationId } : {}),
      name: AUDIT_FEATURE_LABEL[r.feature],
      model: r.model ?? undefined,
      startTime: start,
      endTime: new Date(start.getTime() + r.latency_ms),
      input: r.input_preview,
      output: r.output_preview,
      usage: { input: r.tokens_in, output: r.tokens_out },
      level: r.outcome === "ok" ? "DEFAULT" : r.outcome === "error" ? "ERROR" : "WARNING",
      statusMessage: r.reject_reason ?? r.fallback_reason ?? undefined,
      metadata: callMetadata(r),
    },
  };
}

const tags = (r: AiCallRow) => [r.feature, r.outcome, r.actor_role, ...(r.cache_hit ? ["cache_hit"] : []), ...(isSetupCall(r) ? ["setup"] : [])];

/** rows: calls flushed now that aren't part of an agent run. runs: agent runs that just ended, with their lines + calls. */
export function langfuseEvents(rows: AiCallRow[], runs: RunForTrace[]): LangfuseEvent[] {
  const out: LangfuseEvent[] = [];
  for (const r of rows) {
    if (r.feature === "agent_run" || r.run_id) continue; // sent with its run
    out.push({ kind: "trace", body: { id: r.id, name: traceName(r.feature), timestamp: new Date(r.at), input: r.input_preview, output: r.output_preview, metadata: callMetadata(r), tags: tags(r) } });
    out.push(generation(r, r.id));
  }
  for (const run of runs) {
    const lines = [...run.lines].sort((a, b) => Number(a.content.seq ?? 0) - Number(b.content.seq ?? 0));
    const calls = run.calls.filter((c) => c.feature !== "agent_run");
    out.push({ kind: "trace", body: { id: run.runId, name: COORDINATOR, timestamp: new Date(run.startedAt), output: preview(run.summary), metadata: { duration_ms: run.durationMs, actor_role: "system", ai_calls: calls.length }, tags: ["agent_run"] } });
    // One span per agent that spoke or made an AI call, from its first to its last moment in the run.
    const agents = [...new Set([...lines.map((l) => l.from_agent), ...calls.map((c) => AGENT_OF_FEATURE[c.feature]).filter((a): a is string => !!a)])].filter((a) => a !== "coordinator");
    for (const a of agents) {
      const mine = lines.filter((l) => l.from_agent === a);
      const myCalls = calls.filter((c) => AGENT_OF_FEATURE[c.feature] === a);
      const times = [...mine.map((l) => Date.parse(l.created_at)), ...myCalls.flatMap((c) => [Date.parse(c.at), Date.parse(c.at) + c.latency_ms])].filter(Number.isFinite);
      out.push({
        kind: "span",
        body: {
          id: agentSpanId(run.runId, a),
          traceId: run.runId,
          name: AGENT_NAME[a] ?? a,
          startTime: new Date(Math.min(...times)),
          endTime: new Date(Math.max(...times)),
          output: mine.map((l) => preview(String(l.content.text ?? l.content.type ?? ""))).join("\n") || null,
          metadata: { agent: a, ai_calls: myCalls.length },
        },
      });
    }
    for (const c of calls) {
      const a = AGENT_OF_FEATURE[c.feature];
      out.push(generation(c, run.runId, a ? agentSpanId(run.runId, a) : undefined));
    }
  }
  return out;
}
