// Langfuse wiring (OpenTelemetry, Langfuse JS SDK v6): env names + default host, flush inside after(), honest status
// (on only after a successful export; error with a masked reason), the payload is the masked ai_calls data, and the
// trace shape (Coordinator run → agent spans → AI calls; Helpdesk and Ask Pravah as their own traces).
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AiCallRow } from "@/lib/aiAudit";
import type { ChatResult, LlmProvider } from "@/lib/assistant/llm-types";
import { agentSpanId, COORDINATOR, langfuseEvents, maskTracingReason, tracingStatusText, traceRootId, type LangfuseObservation } from "@/lib/langfuseTrace";
import { tracingText } from "@/components/controlRoom/ControlRoom";
import { trackLlm } from "@/lib/server/ai";
import { runAgents } from "@/lib/server/agents";
import { flushAiAudit, recordAssistantTurn, LANGFUSE_DEFAULT_HOST, langfuseEnabled, langfuseHost, setTraceSinkForTests, withAiContext, withAudit, type TraceSink } from "@/lib/server/audit";
import { sendTestTrace, tracingStatus } from "@/lib/server/tracing";
import { freshMemory, memoryStore, type Store } from "@/lib/server/store";

function captureSink(result: { ok: boolean; reason: string | null } = { ok: true, reason: null }) {
  const sent: LangfuseObservation[] = [];
  let sends = 0;
  const sink: TraceSink & { sent: LangfuseObservation[]; sends: () => number } = {
    sent,
    sends: () => sends,
    send: async (obs) => {
      sends++;
      sent.push(...obs);
      return result;
    },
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
  setTraceSinkForTests(sink);
});
afterEach(() => setTraceSinkForTests(undefined));
const stored = () => mem.ai_calls as unknown as AiCallRow[];
const roots = () => sink.sent.filter((o) => o.parentId === null);
const childrenOf = (id: string) => sink.sent.filter((o) => o.parentId === id);

describe("Langfuse: env names, default host, honest status", () => {
  it("LANGFUSE_PUBLIC_KEY + LANGFUSE_SECRET_KEY turn it on; LANGFUSE_HOST (or LANGFUSE_BASEURL) is optional, default cloud.langfuse.com", () => {
    const env = { ...process.env };
    try {
      for (const k of ["LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY", "LANGFUSE_HOST", "LANGFUSE_BASE_URL", "LANGFUSE_BASEURL"]) delete process.env[k];
      expect(langfuseEnabled()).toBe(false);
      expect(langfuseHost()).toBe("https://cloud.langfuse.com");
      expect(LANGFUSE_DEFAULT_HOST).toBe("https://cloud.langfuse.com");
      process.env.LANGFUSE_PUBLIC_KEY = "pk-test";
      expect(langfuseEnabled()).toBe(false); // both keys needed
      process.env.LANGFUSE_SECRET_KEY = "sk-test";
      expect(langfuseEnabled()).toBe(true);
      process.env.LANGFUSE_BASEURL = "https://us.cloud.langfuse.com";
      expect(langfuseHost()).toBe("https://us.cloud.langfuse.com");
      process.env.LANGFUSE_BASE_URL = "https://jp.cloud.langfuse.com/";
      expect(langfuseHost()).toBe("https://jp.cloud.langfuse.com"); // the SDK's own name; trailing slash dropped
      process.env.LANGFUSE_HOST = "https://eu.example.test";
      expect(langfuseHost()).toBe("https://eu.example.test");
    } finally {
      process.env = env;
    }
  });
  it("status: 'on' only after the last export succeeded; 'error' with a masked reason; shared via the store", async () => {
    expect(tracingStatusText({ state: "off", reason: null, at: null })).toBe("Tracing: off (local log only)");
    expect(await tracingStatus(store)).toMatchObject({ state: "pending" }); // keys set, nothing exported yet
    expect(tracingText(await tracingStatus(store))).not.toBe("Tracing: Langfuse on");
    const llm = trackLlm(fake("Hello."), "assistant", store);
    await llm.chat([{ role: "user", content: "Hi" }], []);
    await flushAiAudit();
    expect(await tracingStatus(store)).toMatchObject({ state: "on", reason: null });
    expect(tracingText(await tracingStatus(store))).toBe("Tracing: Langfuse on");
    // A failed export → error, with the reason masked (no keys, no auth header).
    setTraceSinkForTests(captureSink({ ok: false, reason: maskTracingReason(`401 Unauthorized for ${"sk-lf"}-abc123 with Basic cGstbGY6c2s=`) }));
    await llm.chat([{ role: "user", content: "Hi again" }], []);
    await flushAiAudit();
    const st = await tracingStatus(store);
    expect(st.state).toBe("error");
    expect(st.reason).toBe("401 Unauthorized for [key] with Basic [masked]");
    expect(tracingText(st)).toBe("Tracing: error");
    expect(tracingStatusText(st)).toBe("Tracing: error — 401 Unauthorized for [key] with Basic [masked]");
    setTraceSinkForTests(null);
    expect((await tracingStatus(store)).state).toBe("off");
    expect(readFileSync("src/components/AiAudit.tsx", "utf8")).toContain("tracing={data ? data.tracing : null}");
  });
  it("HR's Send test trace: one fixed span (no person, no data), ok / error; the route is HR only", async () => {
    expect(await sendTestTrace(store)).toMatchObject({ state: "on" });
    expect(sink.sent).toEqual([expect.objectContaining({ name: "Tracing test", parentId: null, trace: expect.objectContaining({ tags: ["test"] }) })]);
    setTraceSinkForTests(captureSink({ ok: false, reason: "404 Not Found" }));
    expect(await sendTestTrace(store)).toMatchObject({ state: "error", reason: "404 Not Found" });
    setTraceSinkForTests(null);
    expect((await sendTestTrace(store)).state).toBe("off");
    const route = readFileSync("src/app/api/tracing/test/route.ts", "utf8");
    expect(route).toMatch(/role !== "hr"\) return NextResponse\.json\(\{ error: "Only HR can send a test trace" \}, \{ status: 403 \}\)/);
    expect(readFileSync("src/components/controlRoom/ControlRoom.tsx", "utf8")).toMatch(/if \(me\.role !== "hr"\) return null;[\s\S]*Send test trace/);
  });
  it("OpenTelemetry, not the removed ingestion API: v6 packages, the OTel endpoint, a private provider, forceFlush; legacy package gone", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.dependencies.langfuse).toBeUndefined();
    expect(pkg.dependencies["@langfuse/otel"]).toMatch(/^\^6\./);
    expect(pkg.dependencies["@langfuse/tracing"]).toMatch(/^\^6\./);
    const src = readFileSync("src/lib/server/tracing.ts", "utf8");
    expect(src).toContain("/api/public/otel/v1/traces");
    expect(src).toContain("setLangfuseTracerProvider(provider)");
    expect(src).toMatch(/await processor\.forceFlush\(\)/);
    expect(src).not.toMatch(/console\.\w+\([^)]*(secretKey|publicKey|Authorization)/);
    expect(src).not.toMatch(/sk-lf-[A-Za-z0-9]|pk-lf-[A-Za-z0-9]/);
  });
  it("flushed on serverless: the audit flush runs inside after() (waitUntil on Vercel) and ends with the export", async () => {
    const src = readFileSync("src/lib/server/audit.ts", "utf8");
    expect(src).toMatch(/after\(job\)/);
    expect(src).toMatch(/await sendToLangfuse\(/);
    expect(src).toMatch(/await sendObservations\(/);
    const llm = trackLlm(fake("Hello."), "assistant", store);
    await llm.chat([{ role: "user", content: "Hi" }], []);
    await flushAiAudit();
    expect(sink.sent.length).toBeGreaterThan(0);
    expect(sink.sends()).toBe(1);
  });
});

describe("Langfuse: the payload is the masked one (same as ai_calls)", () => {
  const PII = "Write to priya.nair@example.com or call +91 98765 43210, PAN ABCDE1234F, Aadhaar 1234 5678 9012.";
  it("Ask Pravah: input/output are the stored masked previews; a role, never a person id", async () => {
    const llm = trackLlm(fake(`Sure — ${PII}`), "assistant", store);
    await withAiContext({ actorId: "emp_sneha" }, () => llm.chat([{ role: "user", content: `Question: ${PII}` }], []));
    await flushAiAudit();
    const row = stored().find((r) => r.feature === "assistant")!;
    const root = roots()[0];
    const gen = childrenOf(root.id)[0];
    // Input/output on the observations (trace-level input/output is deprecated in Langfuse v4+).
    expect(root).toMatchObject({ id: traceRootId(row.id), name: "Ask Pravah", attributes: { input: row.input_preview, output: row.output_preview }, trace: { name: "Ask Pravah" } });
    expect(gen).toMatchObject({ asType: "generation", attributes: { input: row.input_preview, output: row.output_preview, model: "openai/gpt-oss-120b", usageDetails: { input: 12, output: 34 } } });
    const json = JSON.stringify(sink.sent);
    for (const raw of ["priya.nair@example.com", "98765 43210", "ABCDE1234F", "1234 5678 9012", "emp_sneha"]) expect(json).not.toContain(raw);
    expect(json).toContain("[masked]");
    expect(root.trace!.metadata.actor_role).toBe("joiner");
    expect(root.trace!.tags).toEqual(expect.arrayContaining(["assistant", "ok", "joiner"]));
  });
  it("Helpdesk (anonymous): its own trace, the anonymised question only, no person id even in memory", async () => {
    const llm = trackLlm(fake('{"class":"answer"}'), "triage", store);
    await withAiContext({ actorId: "emp_sneha" }, () => llm.chat([{ role: "user", content: `<question>Can I share ${PII}</question><closest>doc_pii</closest>` }], []));
    await flushAiAudit();
    const row = stored().find((r) => r.feature === "helpdesk")!;
    expect(roots()[0]).toMatchObject({ name: "Helpdesk", attributes: { input: row.input_preview } });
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
    const trace = roots().find((o) => o.name === COORDINATOR)!;
    expect(trace).toMatchObject({ asType: "agent", trace: { name: COORDINATOR, tags: ["agent_run"] } });
    const runId = trace.id;
    const spans = childrenOf(runId).filter((o) => o.asType === "agent").map((o) => o.name);
    expect(spans).toEqual(expect.arrayContaining(["Risk", "Journey", "Follow-up", "Analyst"]));
    for (const n of spans) expect(["Risk", "Journey", "Follow-up", "Analyst", "Helpdesk"]).toContain(n);
    const drafts = sink.sent.find((o) => o.asType === "generation" && o.name === "Agent drafts")!;
    expect(drafts.parentId).toBe(agentSpanId(runId, "nudge"));
    expect(drafts.attributes.metadata).toMatchObject({ model: "openai/gpt-oss-120b", tokens_in: 12, tokens_out: 34, cache_hit: false, outcome: "validated_reject", fallback: "rules" });
    expect(drafts.attributes.level).toBe("WARNING");
    expect(String((drafts.attributes.metadata as { validation: string }).validation)).toMatch(/^rejected: /);
    // No run call is also sent as a loose trace; parents always come before children.
    expect(roots().every((o) => o.id === runId || o.name !== "Agent drafts")).toBe(true);
    sink.sent.forEach((o, i) => o.parentId && expect(sink.sent.findIndex((p) => p.id === o.parentId)).toBeLessThan(i));
  });
  it("pure shape: metadata on every call (model, latency, tokens, cache hit, fallback, validation)", () => {
    const base = { id: "aic_1", at: "2026-12-29T10:00:00.000Z", model: "m", prompt_version: "p", latency_ms: 800, tokens_in: 5, tokens_out: 7, cache_hit: false, outcome: "ok", reject_reason: null, fallback_reason: null, run_id: "run_1", actor_role: "system", input_preview: "in", output_preview: "out" };
    const ev = langfuseEvents([], [{ runId: "run_1", startedAt: base.at, durationMs: 2000, summary: "done", lines: [{ from_agent: "risk", created_at: base.at, content: { text: "5 joiners checked", seq: 1 } }], calls: [{ ...base, feature: "insight" } as unknown as AiCallRow, { ...base, id: "aic_2", feature: "agent_draft", outcome: "fallback", fallback_reason: "timeout" } as unknown as AiCallRow] }]);
    expect(ev.filter((e) => e.parentId === null).map((e) => e.name)).toEqual(["Coordinator"]);
    // Journey took part but said nothing → still a span, "nothing new".
    expect(ev.filter((e) => e.parentId === "run_1").map((e) => e.name).sort()).toEqual(["Analyst", "Follow-up", "Journey", "Risk"]);
    expect(ev.find((e) => e.id === "run_1:journey")!.attributes.output).toBe("nothing new");
    const ins = ev.find((e) => e.id === "aic_1")!;
    expect(ins).toMatchObject({ parentId: "run_1:insight", name: "Analyst agent", asType: "generation" });
    expect(ins.endTime.getTime() - ins.startTime.getTime()).toBe(800); // explicit times from the stored row
    expect(ins.attributes.metadata).toMatchObject({ model: "m", latency_ms: 800, tokens_in: 5, tokens_out: 7, cache_hit: false, fallback: null, validation: "passed" });
    expect(ev.find((e) => e.id === "aic_2")!.attributes).toMatchObject({ level: "WARNING", statusMessage: "timeout", metadata: { fallback: "timeout", validation: "no reply" } });
  });
});

describe("Langfuse: one trace per Ask Pravah question", () => {
  const seq = (...replies: (ChatResult | Error)[]): LlmProvider => {
    let i = 0;
    return { name: "groq", model: "openai/gpt-oss-120b", available: true, chat: async () => { const r = replies[i++]; if (r instanceof Error) throw Object.assign(r, { status: 503 }); return r; } };
  };
  const toolCall: ChatResult = { content: null, tool_calls: [{ id: "t1", type: "function", function: { name: "search_docs", arguments: "{}" } }], usage: { in: 40, out: 8 } } as unknown as ChatResult;
  it("root span 'Ask Pravah' → tool-call step, then the answer, in order; the masked final answer is the output", async () => {
    const llm = trackLlm(seq(toolCall, { content: "Stay in DLF Phase 3 — call +91 98765 43210.", tool_calls: [], usage: { in: 90, out: 30 } }), "assistant", store);
    await withAiContext({ actorId: "emp_kabir", traceKey: "ask_1" }, async () => {
      await llm.chat([{ role: "user", content: "Where should I stay near the office?" }], []);
      await llm.chat([{ role: "user", content: "Where should I stay near the office?" }], []);
    });
    recordAssistantTurn({ traceKey: "ask_1", question: "Where should I stay near the office?", answer: "Stay in DLF Phase 3 — call +91 98765 43210.", mode: "ai" });
    await flushAiAudit();
    expect(roots()).toHaveLength(1);
    const root = roots()[0];
    expect(root).toMatchObject({ name: "Ask Pravah", attributes: { input: "Where should I stay near the office?" }, trace: { name: "Ask Pravah", tags: expect.arrayContaining(["assistant", "joiner", "ai"]) } });
    expect(String(root.attributes.output)).toContain("Stay in DLF Phase 3");
    expect(String(root.attributes.output)).not.toContain("98765 43210");
    const kids = childrenOf(root.id);
    expect(kids.map((k) => [k.asType, k.name])).toEqual([["generation", "Assistant · tool call"], ["generation", "Assistant · answer"]]);
    expect(kids[0].attributes.output).toBe("tool calls: search_docs");
    expect(kids[1].attributes.output).toBe(root.attributes.output);
    expect(stored().filter((r) => r.feature === "assistant")).toHaveLength(2); // ai_calls is unchanged: one row per call
  });
  it("offline fallback: the failed call is a span with its reason, the answer an 'Offline fallback' span, tagged fallback — no empty generation", async () => {
    const llm = trackLlm(seq(toolCall, new Error("groq returned 503")), "assistant", store);
    await withAiContext({ actorId: "emp_kabir", traceKey: "ask_2" }, async () => {
      await llm.chat([{ role: "user", content: "Where should I stay?" }], []);
      await llm.chat([{ role: "user", content: "Where should I stay?" }], []).catch(() => undefined);
    });
    recordAssistantTurn({ traceKey: "ask_2", question: "Where should I stay?", answer: "From the Relocation & stay guide: DLF Phase 3 and Sikanderpur are closest.", mode: "offline", reason: "AI offline — provider error" });
    await flushAiAudit();
    expect(roots()).toHaveLength(1);
    const root = roots()[0];
    expect(root.trace!.tags).toContain("fallback");
    expect(root.attributes.output).toMatch(/^From the Relocation/);
    const kids = childrenOf(root.id);
    expect(kids.map((k) => [k.asType, k.name])).toEqual([["generation", "Assistant · tool call"], ["span", "Assistant call failed"], ["span", "Offline fallback"]]);
    expect(kids[2].attributes.output).toBe(root.attributes.output);
    for (const k of kids.filter((x) => x.asType === "generation")) expect(k.attributes.output).toBeTruthy();
  });
  it("the route gives every question its own trace key and records the final answer", () => {
    const src = readFileSync("src/app/api/assistant/route.ts", "utf8");
    expect(src).toMatch(/withAiContext\(\{ actorId: me\.id, traceKey \}, \(\) => runAssistant\(/);
    expect(src).toMatch(/turn\(reply\)/);
  });
});
