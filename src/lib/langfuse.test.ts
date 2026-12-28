// Langfuse wiring: env names + default host, flush inside after(), the payload is the masked ai_calls data, and the
// trace shape (Coordinator run → agent spans → AI calls; Helpdesk and Ask Pravah as their own traces).
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AiCallRow } from "@/lib/aiAudit";
import type { ChatResult, LlmProvider } from "@/lib/assistant/llm-types";
import { agentSpanId, COORDINATOR, langfuseEvents } from "@/lib/langfuseTrace";
import { tracingText } from "@/components/controlRoom/ControlRoom";
import { trackLlm } from "@/lib/server/ai";
import { runAgents } from "@/lib/server/agents";
import { flushAiAudit, LANGFUSE_DEFAULT_HOST, langfuseEnabled, langfuseHost, setLangfuseSinkForTests, withAiContext, withAudit, type LangfuseSink } from "@/lib/server/audit";
import { freshMemory, memoryStore, type Store } from "@/lib/server/store";

type Sent = { kind: "trace" | "span" | "generation"; body: Record<string, unknown> };
function captureSink() {
  const sent: Sent[] = [];
  let flushed = 0;
  const sink: LangfuseSink & { sent: Sent[]; flushed: () => number } = {
    sent,
    flushed: () => flushed,
    trace: (b) => sent.push({ kind: "trace", body: b }),
    span: (b) => sent.push({ kind: "span", body: b }),
    generation: (b) => sent.push({ kind: "generation", body: b }),
    flushAsync: async () => void flushed++,
  };
  return sink;
}
const fake = (content: string): LlmProvider => ({ name: "groq", model: "openai/gpt-oss-120b", available: true, chat: async (): Promise<ChatResult> => ({ content, tool_calls: [], usage: { in: 12, out: 34 } }) });

let mem: ReturnType<typeof freshMemory>;
let store: Store;
let sink: ReturnType<typeof captureSink>;
beforeEach(() => {
  mem = freshMemory();
  store = memoryStore(mem);
  sink = captureSink();
  setLangfuseSinkForTests(sink);
});
afterEach(() => setLangfuseSinkForTests(undefined));
const stored = () => mem.ai_calls as unknown as AiCallRow[];

describe("Langfuse: env names, default host, honest status", () => {
  it("LANGFUSE_PUBLIC_KEY + LANGFUSE_SECRET_KEY turn it on; LANGFUSE_HOST (or LANGFUSE_BASEURL) is optional, default cloud.langfuse.com", () => {
    const env = { ...process.env };
    try {
      for (const k of ["LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY", "LANGFUSE_HOST", "LANGFUSE_BASEURL"]) delete process.env[k];
      expect(langfuseEnabled()).toBe(false);
      expect(langfuseHost()).toBe("https://cloud.langfuse.com");
      expect(LANGFUSE_DEFAULT_HOST).toBe("https://cloud.langfuse.com");
      process.env.LANGFUSE_PUBLIC_KEY = "pk-test";
      expect(langfuseEnabled()).toBe(false); // both keys needed
      process.env.LANGFUSE_SECRET_KEY = "sk-test";
      expect(langfuseEnabled()).toBe(true);
      process.env.LANGFUSE_BASEURL = "https://us.cloud.langfuse.com";
      expect(langfuseHost()).toBe("https://us.cloud.langfuse.com");
      process.env.LANGFUSE_HOST = "https://eu.example.test";
      expect(langfuseHost()).toBe("https://eu.example.test");
    } finally {
      process.env = env;
    }
  });
  it("Control Room status says only what the server knows", () => {
    expect(tracingText(true)).toBe("Tracing: Langfuse on");
    expect(tracingText(false)).toBe("Tracing: off (local log only)");
    expect(readFileSync("src/components/AiAudit.tsx", "utf8")).toContain("tracing={data ? data.langfuse : null}");
  });
  it("flushed on serverless: the audit flush runs inside after() (waitUntil on Vercel) and ends with flushAsync()", async () => {
    const src = readFileSync("src/lib/server/audit.ts", "utf8");
    expect(src).toMatch(/after\(job\)/);
    expect(src).toMatch(/await sendToLangfuse\(/);
    expect(src).toMatch(/await client\.flushAsync\(\)/);
    const llm = trackLlm(fake("Hello."), "assistant", store);
    await llm.chat([{ role: "user", content: "Hi" }], []);
    await flushAiAudit();
    expect(sink.sent.length).toBeGreaterThan(0);
    expect(sink.flushed()).toBe(1);
  });
});

describe("Langfuse: the payload is the masked one (same as ai_calls)", () => {
  const PII = "Write to priya.nair@example.com or call +91 98765 43210, PAN ABCDE1234F, Aadhaar 1234 5678 9012.";
  it("Ask Pravah: input/output are the stored masked previews; a role, never a person id", async () => {
    const llm = trackLlm(fake(`Sure — ${PII}`), "assistant", store);
    await withAiContext({ actorId: "emp_sneha" }, () => llm.chat([{ role: "user", content: `Question: ${PII}` }], []));
    await flushAiAudit();
    const row = stored().find((r) => r.feature === "assistant")!;
    const trace = sink.sent.find((e) => e.kind === "trace")!;
    const gen = sink.sent.find((e) => e.kind === "generation")!;
    expect(trace.body).toMatchObject({ name: "Ask Pravah", input: row.input_preview, output: row.output_preview });
    expect(gen.body).toMatchObject({ input: row.input_preview, output: row.output_preview, model: "openai/gpt-oss-120b" });
    const json = JSON.stringify(sink.sent);
    for (const raw of ["priya.nair@example.com", "98765 43210", "ABCDE1234F", "1234 5678 9012", "emp_sneha"]) expect(json).not.toContain(raw);
    expect(json).toContain("[masked]");
    expect((trace.body.metadata as { actor_role: string }).actor_role).toBe("joiner");
  });
  it("Helpdesk (anonymous): its own trace, the anonymised question only, no person id even in memory", async () => {
    const llm = trackLlm(fake('{"class":"answer"}'), "triage", store);
    await withAiContext({ actorId: "emp_sneha" }, () => llm.chat([{ role: "user", content: `<question>Can I share ${PII}</question><closest>doc_pii</closest>` }], []));
    await flushAiAudit();
    const row = stored().find((r) => r.feature === "helpdesk")!;
    const trace = sink.sent.find((e) => e.kind === "trace")!;
    expect(trace.body).toMatchObject({ name: "Helpdesk", input: row.input_preview });
    const json = JSON.stringify(sink.sent);
    expect(json).not.toContain("emp_sneha");
    expect(json).not.toContain("closest");
    expect(json).not.toContain("priya.nair@example.com");
  });
});

describe("Langfuse: one trace per agent run (Coordinator), each agent's AI call inside its span", () => {
  it("a real run: Coordinator trace, agent spans named as in the Control Room, the drafts call under Follow-up with validation metadata", async () => {
    // A reply that fails the drafts checks → a validation reject, the rules word it.
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, withAudit(trackLlm(fake("not json"), "agents", store), {}));
    await flushAiAudit();
    const trace = sink.sent.find((e) => e.kind === "trace" && e.body.name === COORDINATOR)!;
    expect(trace).toBeTruthy();
    const runId = trace.body.id as string;
    const spans = sink.sent.filter((e) => e.kind === "span" && e.body.traceId === runId).map((e) => e.body.name);
    expect(spans).toEqual(expect.arrayContaining(["Risk", "Follow-up"]));
    for (const n of spans) expect(["Risk", "Journey", "Follow-up", "Analyst", "Helpdesk"]).toContain(n);
    const drafts = sink.sent.find((e) => e.kind === "generation" && e.body.traceId === runId && e.body.name === "Agent drafts")!;
    expect(drafts.body.parentObservationId).toBe(agentSpanId(runId, "nudge"));
    expect(drafts.body.metadata).toMatchObject({ model: "openai/gpt-oss-120b", tokens_in: 12, tokens_out: 34, cache_hit: false, outcome: "validated_reject", fallback: "rules" });
    expect(String((drafts.body.metadata as { validation: string }).validation)).toMatch(/^rejected: /);
    // No run call is also sent as a loose trace.
    expect(sink.sent.filter((e) => e.kind === "trace").every((e) => e.body.id === runId || e.body.name !== "Agent drafts")).toBe(true);
  });
  it("pure shape: metadata on every call (model, latency, tokens, cache hit, fallback, validation)", () => {
    const base = { id: "aic_1", at: "2026-12-29T10:00:00.000Z", model: "m", prompt_version: "p", latency_ms: 800, tokens_in: 5, tokens_out: 7, cache_hit: false, outcome: "ok", reject_reason: null, fallback_reason: null, run_id: "run_1", actor_role: "system", input_preview: "in", output_preview: "out" };
    const ev = langfuseEvents([], [{ runId: "run_1", startedAt: base.at, durationMs: 2000, summary: "done", lines: [{ from_agent: "risk", created_at: base.at, content: { text: "5 joiners checked", seq: 1 } }], calls: [{ ...base, feature: "insight" } as unknown as AiCallRow, { ...base, id: "aic_2", feature: "agent_draft", outcome: "fallback", fallback_reason: "timeout" } as unknown as AiCallRow] }]);
    expect(ev.filter((e) => e.kind === "trace").map((e) => e.body.name)).toEqual(["Coordinator"]);
    expect(ev.filter((e) => e.kind === "span").map((e) => e.body.name).sort()).toEqual(["Analyst", "Follow-up", "Risk"]);
    const ins = ev.find((e) => e.body.id === "aic_1")!.body;
    expect(ins).toMatchObject({ parentObservationId: "run_1:insight", name: "Analyst agent" });
    expect(ins.metadata).toMatchObject({ model: "m", latency_ms: 800, tokens_in: 5, tokens_out: 7, cache_hit: false, fallback: null, validation: "passed" });
    expect(ev.find((e) => e.body.id === "aic_2")!.body.metadata).toMatchObject({ fallback: "timeout", validation: "no reply" });
  });
});
