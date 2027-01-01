import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { anonPreview, buildRunTraces, maskPii, preview, summariseCalls, type AiCallRow } from "@/lib/aiAudit";
import type { ChatMessage, LlmProvider } from "@/lib/assistant/llm-types";
import { cacheGet, cacheSet, realDay, trackLlm } from "@/lib/server/ai";
import { generateInsights } from "@/lib/server/attentionInsights";
import { askAnonymous } from "@/lib/server/anon";
import { flushAiAudit, withAiContext } from "@/lib/server/audit";
import { runAgents } from "@/lib/server/agents";
import { freshMemory, memoryStore, type Store } from "@/lib/server/store";

function fake(reply: (messages: ChatMessage[]) => string | Error, model = "fake-model"): LlmProvider {
  return {
    name: "fake",
    model,
    available: true,
    async chat(messages) {
      const r = reply(messages);
      if (r instanceof Error) throw r;
      return { content: r, tool_calls: [], usage: { in: 120, out: 30 } };
    },
  };
}

let store: Store;
beforeEach(() => {
  store = memoryStore(freshMemory());
});

async function rows(): Promise<AiCallRow[]> {
  await flushAiAudit();
  return store.all<AiCallRow>("ai_calls");
}

describe("AI audit: every path writes one row, from the provider wrapper", () => {
  it("ok: model, tokens, latency, prompt version and the caller's role (never their id)", async () => {
    const llm = trackLlm(fake(() => "Leave is 18 days a year."), "assistant", store, 100);
    await withAiContext({ actorId: "emp_meera" }, () => llm.chat([{ role: "user", content: "How much leave? Mail me at meera.joshi@acevector.example" }], []));
    const [r] = await rows();
    expect(r).toMatchObject({ feature: "assistant", outcome: "ok", model: "fake-model", tokens_in: 120, tokens_out: 30, cache_hit: false, actor_role: "hr", prompt_version: "assistant@1" });
    expect(r.input_preview).toBe("How much leave? Mail me at [masked]");
    expect(JSON.stringify(r)).not.toContain("emp_meera");
  });

  it("validation reject: the reply failed the feature's checks → validated_reject with the reason", async () => {
    const llm = trackLlm(fake(() => "not json at all"), "attention", store, 100);
    await expect(generateInsights([{ id: "emp_sneha" } as never], llm)).rejects.toThrow(/didn't match/);
    const [r] = await rows();
    expect(r).toMatchObject({ feature: "attention", outcome: "validated_reject", reject_reason: "The insights didn't match the expected JSON", fallback_reason: "rules" });
  });

  it("fallback: a timeout and the daily budget are fallbacks with a reason; a provider 500 is an error", async () => {
    const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    await trackLlm(fake(() => timeout), "summaries", store, 100).chat([{ role: "user", content: "x" }], []).catch(() => undefined);
    await trackLlm(fake(() => "fine"), "review", store, 0).chat([{ role: "user", content: "x" }], []).catch(() => undefined);
    await trackLlm(fake(() => Object.assign(new Error("groq returned 500"), { status: 500 })), "insights", store, 100).chat([{ role: "user", content: "x" }], []).catch(() => undefined);
    const byFeature = Object.fromEntries((await rows()).map((r) => [r.feature, r]));
    expect(byFeature.summary).toMatchObject({ outcome: "fallback", fallback_reason: "timeout" });
    expect(byFeature.review_pack).toMatchObject({ outcome: "fallback", fallback_reason: "daily limit", latency_ms: 0 });
    expect(byFeature.content_gaps).toMatchObject({ outcome: "error", fallback_reason: "provider 500" });
  });

  it("cache hit: no model call, cache_hit true", async () => {
    await cacheSet("answer:x", "assistant", { text: "Cached answer" }, 24, store);
    expect(await cacheGet("answer:x", "assistant", store)).toEqual({ text: "Cached answer" });
    const [r] = await rows();
    expect(r).toMatchObject({ feature: "assistant", cache_hit: true, outcome: "ok", model: null });
  });

  it("agent runs: one agent_run row, and each LLM call in it carries the same run id", async () => {
    const llm = trackLlm(fake(() => "{}"), "agents", store, 100);
    const run = await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, llm);
    const all = await rows();
    const runRow = all.find((r) => r.feature === "agent_run");
    expect(runRow).toMatchObject({ run_id: run.run_id, actor_role: "system", outcome: "ok" });
    const calls = all.filter((r) => r.run_id === run.run_id && r.feature !== "agent_run");
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => (c.feature === "agent_draft" || c.feature === "insight") && c.actor_role === "system")).toBe(true);
    expect(calls.some((c) => c.outcome === "validated_reject")).toBe(true); // "{}" is not a valid draft reply

    const msgs = await store.all<{ run_id: string; from_agent: string; to_agent: string; created_at: string; content: Record<string, unknown> }>("agent_messages");
    const [trace] = buildRunTraces(all, msgs as never);
    expect(trace.run_id).toBe(run.run_id);
    expect(trace.steps[0]).toMatchObject({ kind: "line", type: "run_start" });
    expect(trace.steps.some((s) => s.kind === "llm")).toBe(true);
  });
});

describe("AI audit: privacy", () => {
  it("masks emails, phone numbers and PAN/Aadhaar-like numbers, and leaves dates and scores alone", () => {
    expect(maskPii("Write to ravi.k@gmail.com or call +91 98765 43210 / 9876543210")).toBe("Write to [masked] or call [masked] / [masked]");
    expect(maskPii("PAN ABCDE1234F, Aadhaar 1234 5678 9012")).toBe("PAN [masked], Aadhaar [masked]");
    expect(maskPii("Due 2026-12-23, scored 4/5, 30 days late, 120 tasks")).toBe("Due 2026-12-23, scored 4/5, 30 days late, 120 tasks");
    expect(preview("x".repeat(1000))!.length).toBe(300);
    expect(anonPreview(`<question>${"why ".repeat(60)}</question>\nClosest document (didn't answer it): Leave policy`)!.length).toBeLessThanOrEqual(120);
  });

  it("anonymous questions carry no person id — not even when the request had one — and keep only the first 120 characters", async () => {
    const small = fake(() => JSON.stringify({ class: "needs_hr", reason: "personal_situation", draft: "HR will reply." }), "fake-small");
    // (A question with contact details is held by the rules before any model call, so none here.)
    const question = "Can I bring my dog to the office on Fridays, and who would approve that request? I would also like to know about remote days.";
    await withAiContext({ actorId: "emp_sneha" }, () => askAnonymous({ question }, store, trackLlm(fake(() => "{}"), "anonymous", store, 100), trackLlm(small, "triage", store, 100)));
    const all = await rows();
    expect(all.length).toBeGreaterThan(0);
    for (const r of all) {
      expect(r.feature).toBe("helpdesk");
      expect(r.actor_role).toBe("joiner");
      expect(JSON.stringify(r)).not.toMatch(/emp_|sneha/i);
      expect(r.input_preview).toBe(`${question.slice(0, 119)}…`);
    }
  });
});

describe("AI audit: summary tiles", () => {
  it("counts calls, cache hits, rejects and fallbacks for today; latency only from model calls", () => {
    const day = realDay();
    const row = (o: Partial<AiCallRow>): AiCallRow => ({ id: Math.random().toString(36), at: `${day}T10:00:00.000Z`, feature: "assistant", model: "m", prompt_version: "v", latency_ms: 100, tokens_in: 1, tokens_out: 1, cache_hit: false, outcome: "ok", reject_reason: null, fallback_reason: null, run_id: null, actor_role: "hr", input_preview: null, output_preview: null, ...o });
    const s = summariseCalls(
      [
        row({ latency_ms: 100 }),
        row({ latency_ms: 300 }),
        row({ latency_ms: 900, outcome: "validated_reject", reject_reason: "bad JSON" }),
        row({ cache_hit: true, latency_ms: 0 }),
        row({ outcome: "fallback", fallback_reason: "daily limit", latency_ms: 0 }),
        row({ outcome: "fallback", fallback_reason: "timeout", latency_ms: 15000 }),
        row({ feature: "agent_run", latency_ms: 5000 }),
        row({ at: "2020-01-01T00:00:00.000Z" }),
      ],
      day,
    );
    expect(s).toMatchObject({ calls: 4, cacheHits: 1, hitRate: 20, rejects: 1, fallbacks: 2, p50: 300, p95: 900 });
    expect(s.fallbacksByReason).toEqual([
      { reason: "daily limit", count: 1 },
      { reason: "timeout", count: 1 },
    ]);
  });
});

describe("AI audit: HR only", () => {
  it("the API answers 403 to managers and joiners, 200 to HR", async () => {
    const { GET } = await import("@/app/api/ai-audit/route");
    const status = async (who: string) => (await GET(new Request(`http://x/api/ai-audit?actorId=${who}`))).status;
    expect(await status("emp_ananya")).toBe(403);
    expect(await status("emp_sneha")).toBe(403);
    expect(await status("emp_meera")).toBe(200);
  });

  it("the page answers HTTP 403 with “Not allowed — HR only” for anyone but HR (no experimental flag)", async () => {
    const { proxy, config } = await import("@/proxy");
    // The proxy runs on /hr/ai (and, for real login, on every page); in demo mode it gates only /hr/ai.
    expect(config.matcher.some((m) => new RegExp(`^${m.replace("/((?!", "/(?!(?:").replace(").*)", ")).*")}$`).test("/hr/ai"))).toBe(true);
    expect((await proxy(new NextRequest("http://x/joiner?as=emp_sneha"))).headers.get("x-middleware-rewrite")).toBeNull();
    const at = async (as: string | null) => proxy(new NextRequest(`http://x/hr/ai${as ? `?as=${as}` : ""}`));
    for (const who of ["emp_ananya", "emp_sneha", "emp_nobody"]) {
      const res = await at(who);
      expect(res.status).toBe(403);
      expect(res.headers.get("x-middleware-rewrite")).toContain(`/hr/ai/not-allowed?as=${who}`);
    }
    expect((await at("emp_meera")).headers.get("x-middleware-rewrite")).toBeNull();
    expect((await at(null)).headers.get("x-middleware-rewrite")).toBeNull();

    // Second line of defence: the page itself renders the same message.
    const { default: Page } = await import("@/app/hr/ai/page");
    const { NotAllowed } = await import("@/components/NotAllowed");
    expect(((await Page({ searchParams: Promise.resolve({ as: "emp_ananya" }) })) as { type: unknown }).type).toBe(NotAllowed);
    expect(((await Page({ searchParams: Promise.resolve({ as: "emp_meera" }) })) as { type: unknown }).type).not.toBe(NotAllowed);
  }, 30_000); // first import of the proxy and the page can take over 5 s when the whole suite runs in parallel
});
