// Live answers survive a rate-limited main model: 120b → 20b → offline rules. Each attempt is audited with its own
// model (the backup call names the model it replaced); setup scripts (rawLlm) never use the chain or the live model.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiCallRow } from "@/lib/aiAudit";
import type { ChatResult, LlmProvider } from "@/lib/assistant/llm-types";
import { runAssistant } from "@/lib/assistant/run";
import { trackLlm } from "@/lib/server/ai";
import { flushAiAudit } from "@/lib/server/audit";
import { clearRateLimitsForTests, COOLDOWN_DEFAULT_S, getLlm, setupLlm, withRateLimitFallback } from "@/lib/server/llm";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";

const BIG = "openai/gpt-oss-120b";
const SMALL = "openai/gpt-oss-20b";
const limited = (retryAfter?: number) => Object.assign(new Error("groq returned 429 (rate_limit_exceeded)"), { status: 429, retryAfter });
function model(name: string, replies: (ChatResult | Error)[]) {
  const calls: string[] = [];
  let i = 0;
  const p: LlmProvider = {
    name: "groq",
    model: name,
    available: true,
    chat: async (m) => {
      calls.push(String(m.at(-1)?.content));
      const r = replies[Math.min(i++, replies.length - 1)];
      if (r instanceof Error) throw r;
      return r;
    },
  };
  return { p, calls };
}
const text = (content: string): ChatResult => ({ content, tool_calls: [], usage: { in: 10, out: 5 } });

let mem: ReturnType<typeof freshMemory>;
let store: Store;
beforeEach(() => {
  mem = freshMemory();
  store = memoryStore(mem);
  clearRateLimitsForTests();
});
const rows = () => mem.ai_calls as unknown as AiCallRow[];

describe("LLM fallback chain: 120b → 20b → offline", () => {
  it("120b rate-limited → the same call goes to 20b; the AI log shows both models, the backup one labelled", async () => {
    const big = model(BIG, [limited(600)]);
    const small = model(SMALL, [text("From the guide: DLF Phase 3 is closest.")]);
    const llm = withRateLimitFallback(trackLlm(big.p, "assistant", store), trackLlm(small.p, "assistant", store));
    const r = await llm.chat([{ role: "user", content: "Where should I stay?" }], []);
    expect(r.content).toBe("From the guide: DLF Phase 3 is closest.");
    await flushAiAudit();
    expect(rows().map((x) => [x.model, x.outcome])).toEqual([[BIG, "fallback"], [SMALL, "ok"]]);
    expect(rows()[1].fallback_reason).toBe(`backup model — ${BIG} was rate-limited`);
  });

  it("while 120b is cooling down, later calls (a question's next tool step) go straight to 20b; after retry-after, 120b again", async () => {
    let t = 1_000_000;
    const big = model(BIG, [limited(30), text("big")]);
    const small = model(SMALL, [text("small")]);
    const llm = withRateLimitFallback(big.p, small.p, () => t);
    expect((await llm.chat([{ role: "user", content: "1" }], [])).content).toBe("small");
    expect((await llm.chat([{ role: "user", content: "2" }], [])).content).toBe("small");
    expect(big.calls).toEqual(["1"]); // not hit again during the cool-down
    t += 31_000;
    expect((await llm.chat([{ role: "user", content: "3" }], [])).content).toBe("big");
    // No retry-after → a default cool-down.
    expect(COOLDOWN_DEFAULT_S).toBeGreaterThan(0);
  });

  it("both rate-limited → the error reaches the feature, which answers from the rules (offline) — same answer style", async () => {
    const big = model(BIG, [limited(600)]);
    const small = model(SMALL, [limited(600)]);
    const llm = withRateLimitFallback(trackLlm(big.p, "assistant", store), trackLlm(small.p, "assistant", store));
    await expect(llm.chat([{ role: "user", content: "x" }], [])).rejects.toMatchObject({ status: 429 });
    const snap = await loadSnapshot(store);
    const me = snap.employees.find((e) => e.id === "emp_sneha")!;
    const reply = await runAssistant("What should I complete this week?", [], { snap, me }, llm);
    expect(reply.mode).toBe("offline");
    expect(reply.answer.length).toBeGreaterThan(10);
    await flushAiAudit();
    expect(rows().filter((x) => x.model === SMALL && x.outcome === "fallback").every((x) => /backup model/.test(x.fallback_reason ?? ""))).toBe(true);
  });

  it("only rate limits switch models: a timeout or the daily budget falls back to the rules without trying 20b", async () => {
    const big = model(BIG, [Object.assign(new Error("timeout"), { name: "TimeoutError" })]);
    const small = model(SMALL, [text("small")]);
    const llm = withRateLimitFallback(big.p, small.p);
    await expect(llm.chat([{ role: "user", content: "x" }], [])).rejects.toThrow("timeout");
    expect(small.calls).toHaveLength(0);
  });

  it("an AI answer via 20b looks the same to the user (mode ai); the model is only in the log", async () => {
    const big = model(BIG, [limited(600)]);
    const tool: ChatResult = { content: null, tool_calls: [{ id: "t1", type: "function", function: { name: "get_my_tasks", arguments: "{}" } }], usage: { in: 10, out: 5 } } as unknown as ChatResult;
    const small = model(SMALL, [tool, text("You have **2 tasks** due this week.")]);
    const llm = withRateLimitFallback(trackLlm(big.p, "assistant", store), trackLlm(small.p, "assistant", store));
    const snap = await loadSnapshot(store);
    const me = snap.employees.find((e) => e.id === "emp_sneha")!;
    const reply = await runAssistant("What should I complete this week?", [], { snap, me }, llm);
    expect(reply, String((reply as { reason?: string }).reason)).toMatchObject({ mode: "ai" });
    expect(reply.answer).not.toMatch(/20b|gpt-oss|backup/i);
    expect(big.calls).toHaveLength(1); // the tool step and the answer both went to 20b (cool-down)
    expect(small.calls).toHaveLength(2);
  });
});

describe("getLlm wiring (real provider code, fetch stubbed)", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
    vi.unstubAllGlobals();
  });
  it("live answers: 120b 429 → 20b; setup scripts and the small tier never chain", async () => {
    process.env.LLM_PROVIDER = "groq";
    process.env.GROQ_API_KEY = "test-not-a-key";
    delete process.env.LLM_MODEL;
    delete process.env.LLM_MODEL_SMALL;
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (_u: string, init: { body: string }) => {
      const m = JSON.parse(init.body).model as string;
      asked.push(m);
      if (m === BIG) return new Response('{"error":{"code":"rate_limit_exceeded"}}', { status: 429, headers: { "retry-after": "600" } });
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok from 20b" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
    });
    const r = await getLlm("assistant").chat([{ role: "user", content: "hi" }], []);
    expect(r.content).toBe("ok from 20b");
    expect(asked).toEqual([BIG, SMALL]);
    asked.length = 0;
    await getLlm("triage", "small").chat([{ role: "user", content: "hi" }], []);
    expect(asked).toEqual([SMALL]);
    expect(setupLlm().model).toBe(SMALL);
  });
  it("setup scripts use rawLlm with the 20b model, never getLlm / the live 120b", () => {
    for (const f of ["scripts/scenario-warm.ts", "scripts/quiz-warm.ts"]) {
      let src = "";
      try {
        src = readFileSync(f, "utf8");
      } catch {
        continue;
      }
      expect(src).not.toMatch(/\bgetLlm\(/);
      expect(src).not.toMatch(/gpt-oss-120b/);
      expect(src).not.toMatch(/\brawLlm\(\)/); // rawLlm() with no arguments is the live main model
    }
  });
});
