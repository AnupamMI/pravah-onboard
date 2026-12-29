// AI capacity on free tiers: the per-call fallback chain (120b → 20b → qwen → Gemini → rules), model by feature,
// skip-when-exhausted (never retry a used-up model), 429 reset info, pacing under the per-minute limits, the setup
// model kept apart (and closed at its deadline), identical masking for every model, the chip cache and headroom.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiCallRow } from "@/lib/aiAudit";
import type { ChatResult, LlmProvider } from "@/lib/assistant/llm-types";
import { runAssistant } from "@/lib/assistant/run";
import { chipEntry, chipHit, isSuggested, SUGGESTED } from "@/lib/assistant/suggested";
import { chainFor, DEFAULT_MODELS, FEATURE_CHAIN, FREE_LIMITS, headroom, limitedUntil, paceDelay, parseDuration, setupDeadline, setupDeadlinePassed, skipReason, type ModelDay, type ModelSpec } from "@/lib/modelChain";
import { usageSummary } from "@/lib/server/ai";
import { flushAiAudit } from "@/lib/server/audit";
import { chainLlm, ChainExhausted, clearPacingForTests, getLlm, modelDays, setSleepForTests, setupLlm, stripThinking } from "@/lib/server/llm";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";

const BIG = DEFAULT_MODELS.main;
const SMALL = DEFAULT_MODELS.small;
const QWEN = DEFAULT_MODELS.setup;
const GEM = DEFAULT_MODELS.gemini;
const spec = (model: string, provider: "groq" | "gemini" = "groq"): ModelSpec => ({ provider, model, label: model.replace(/^.*\//, "") });
const ENV = { hasGroqKey: true, hasGeminiKey: false };
const limited = (retryAfter?: number, extra: Record<string, unknown> = {}) => Object.assign(new Error("groq returned 429 (rate_limit_exceeded)"), { status: 429, retryAfter, ...extra });
const text = (content: string): ChatResult => ({ content, tool_calls: [], usage: { in: 10, out: 5 } });

/** Fake models: each answers from its own script and records what it was asked. */
function fakes(script: Record<string, (ChatResult | Error)[]>) {
  const asked: string[] = [];
  const make = (s: ModelSpec): LlmProvider => {
    let i = 0;
    return {
      name: s.provider,
      model: s.model,
      available: true,
      chat: async () => {
        asked.push(s.model);
        const list = script[s.model] ?? [new Error(`no script for ${s.model}`)];
        const r = list[Math.min(i++, list.length - 1)];
        if (r instanceof Error) throw r;
        return r;
      },
    };
  };
  return { make, asked };
}

let mem: ReturnType<typeof freshMemory>;
let store: Store;
let t = Date.parse("2026-12-29T10:00:00Z");
const now = () => t;
beforeEach(() => {
  mem = freshMemory();
  store = memoryStore(mem);
  t = Date.parse("2026-12-29T10:00:00Z");
  clearPacingForTests();
  setSleepForTests(async (ms) => {
    t += ms;
  });
});
afterEach(() => setSleepForTests(null));
const rows = () => mem.ai_calls as unknown as AiCallRow[];
const chain = (feature: Parameters<typeof chainFor>[0], script: Record<string, (ChatResult | Error)[]>, specs = chainFor(feature, ENV).map((s) => s)) => {
  const f = fakes(script);
  return { llm: chainLlm(feature, { store, now, make: f.make, specs, setupModel: QWEN }), asked: f.asked };
};
/** Pretend a model has done `n` live requests today. */
async function used(model: string, n: number, setup = false) {
  await store.bumpUsage("2026-12-29", `${setup ? "setup" : "model"}:${model}`, { calls: n, tokens_in: 0, tokens_out: 0 });
}
const fresh = () => modelDays(store, new Date(now()), true);

describe("Model by feature (chain order)", () => {
  it("Ask Pravah starts at 120b; agent drafts, content gaps, summaries and Analyst wording start at 20b", () => {
    expect(chainFor("assistant", ENV).map((s) => s.model)).toEqual([BIG, SMALL, QWEN]);
    for (const f of ["agents", "insights", "summaries"] as const) expect(chainFor(f, ENV).map((s) => s.model)).toEqual([SMALL, QWEN]);
    expect(FEATURE_CHAIN.agents).toBe("light"); // Analyst wording is an agents call
    expect(FEATURE_CHAIN.assistant).toBe("answer");
  });
  it("Gemini (free tier) joins the end of every chain only when GEMINI_API_KEY is set; no key → no model", () => {
    expect(chainFor("assistant", { ...ENV, hasGeminiKey: true }).map((s) => s.model)).toEqual([BIG, SMALL, QWEN, GEM]);
    expect(chainFor("agents", { ...ENV, hasGeminiKey: true }).at(-1)).toMatchObject({ provider: "gemini", model: GEM });
    expect(chainFor("assistant", { hasGroqKey: false, hasGeminiKey: false })).toEqual([]);
    expect(chainFor("assistant", { ...ENV, provider: "none" })).toEqual([]);
  });
});

describe("Fallback chain per call", () => {
  it("in order: 120b rate-limited → 20b answers; the audit row names its model and why the earlier one was skipped", async () => {
    const { llm, asked } = chain("assistant", { [BIG]: [limited(600)], [SMALL]: [text("ok from 20b")] });
    const r = await llm.chat([{ role: "user", content: "hi" }], []);
    expect(r).toMatchObject({ content: "ok from 20b", model: SMALL });
    expect(asked).toEqual([BIG, SMALL]);
    await flushAiAudit();
    expect(rows().map((x) => [x.model, x.outcome])).toEqual([[BIG, "fallback"], [SMALL, "ok"]]);
    expect(rows()[1].fallback_reason).toBe("backup model — gpt-oss-120b: rate-limited (429)");
  });

  it("20b and 120b both out → qwen, then the rules (ChainExhausted reaches the feature → offline answer)", async () => {
    const { llm, asked } = chain("assistant", { [BIG]: [limited(600)], [SMALL]: [limited(600)], [QWEN]: [limited(600)] });
    await expect(llm.chat([{ role: "user", content: "x" }], [])).rejects.toBeInstanceOf(ChainExhausted);
    expect(asked).toEqual([BIG, SMALL, QWEN]);
    const snap = await loadSnapshot(store);
    const me = snap.employees.find((e) => e.id === "emp_sneha")!;
    const reply = await runAssistant("What should I complete this week?", [], { snap, me }, llm);
    expect(reply.mode).toBe("offline");
  });

  it("only capacity errors move on: a timeout goes straight to the rules", async () => {
    const { llm, asked } = chain("assistant", { [BIG]: [Object.assign(new Error("timeout"), { name: "TimeoutError" })], [SMALL]: [text("x")] });
    await expect(llm.chat([{ role: "user", content: "x" }], [])).rejects.toThrow("timeout");
    expect(asked).toEqual([BIG]);
  });
});

describe("Skip when exhausted (never retried)", () => {
  it("a model with today's 100 requests used is skipped without a call; tokens and a pending 429 reset too", async () => {
    await used(BIG, 100);
    const { llm, asked } = chain("assistant", { [BIG]: [text("should not be called")], [SMALL]: [text("20b")] });
    expect((await llm.chat([{ role: "user", content: "x" }], [])).model).toBe(SMALL);
    expect(asked).toEqual([SMALL]);
    await flushAiAudit();
    expect(rows().at(-1)!.fallback_reason).toBe("backup model — gpt-oss-120b: today's requests used up");

    const day = (over: Partial<ModelDay>): ModelDay => ({ model: SMALL, requests: 0, tokens: 0, setupRequests: 0, setupTokens: 0, ...over });
    const at = new Date(now());
    const opts = { live: true, setupModel: QWEN };
    expect(skipReason(spec(SMALL), day({ tokens: 200_000 }), at, opts)).toBe("today's tokens used up");
    expect(skipReason(spec(SMALL), day({ limitedUntil: new Date(now() + 60_000).toISOString() }), at, opts)).toMatch(/^rate-limited until/);
    expect(skipReason(spec(SMALL), day({ remainingRequests: 0 }), at, opts)).toBe("today's requests used up");
    expect(skipReason(spec(SMALL), day({ requests: 60, setupRequests: 40 }), at, opts)).toBe("today's requests used up"); // setup shares the quota
    expect(skipReason(spec(SMALL), day({ requests: 99 }), at, opts)).toBeNull();
  });

  it("a 429 stores its reset (retry-after or x-ratelimit-reset-*) and later calls skip that model until then", async () => {
    const { llm, asked } = chain("assistant", { [BIG]: [limited(undefined, { limits: { resetTokens: "7.5s", resetRequests: "14m24s" } }), text("120b back")], [SMALL]: [text("20b")] });
    await llm.chat([{ role: "user", content: "1" }], []);
    t += 2_000;
    await llm.chat([{ role: "user", content: "2" }], []);
    expect(asked).toEqual([BIG, SMALL, SMALL]); // 120b not retried while limited
    t += 10_000;
    expect((await llm.chat([{ role: "user", content: "3" }], [])).model).toBe(BIG);
    expect(parseDuration("14m24s")).toBe(864);
    expect(parseDuration("1.642s")).toBeCloseTo(1.642);
    expect(parseDuration("2h3m")).toBe(7380);
    // A daily-quota 429 waits for the request reset, not the token one.
    const until = limitedUntil(new Date(0), { resetRequests: "14m24s", resetTokens: "2s", dailyExhausted: true });
    expect(Date.parse(until)).toBe(864_000);
  });

  it("qwen is a live backup only on a day setup hasn't used it", async () => {
    const script = { [BIG]: [limited(600)], [SMALL]: [limited(600)], [QWEN]: [text("qwen")] };
    let c = chain("assistant", script);
    expect((await c.llm.chat([{ role: "user", content: "x" }], [])).model).toBe(QWEN);
    clearPacingForTests();
    mem = freshMemory();
    store = memoryStore(mem);
    await used(QWEN, 3, true); // setup ran today
    c = chain("assistant", script);
    await expect(c.llm.chat([{ role: "user", content: "x" }], [])).rejects.toThrow(/qwen3\.8-27b: kept for setup today/);
    expect(c.asked).not.toContain(QWEN);
  });
});

describe("Pacing under 10 requests and 8K tokens a minute (a queue, no parallel bursts)", () => {
  it("paceDelay waits for the oldest send to leave the window", () => {
    const base = 1_000_000;
    expect(paceDelay([], base, 1000)).toBe(0);
    const ten = Array.from({ length: 10 }, (_, i) => ({ at: base - 50_000 + i, tokens: 100 }));
    expect(paceDelay(ten, base, 100)).toBe(10_000); // the 1st of 10 leaves the minute in 10 s
    expect(paceDelay([{ at: base - 30_000, tokens: 7_500 }], base, 1_000)).toBe(30_000);
    expect(paceDelay([], base, 9_000)).toBe(60_000);
    expect(FREE_LIMITS).toEqual({ requestsPerDay: 100, tokensPerDay: 200_000, requestsPerMinute: 10, tokensPerMinute: 8_000 });
  });
  it("parallel calls to one model run one after another; a call that would wait too long moves to the next model", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const slow: LlmProvider = {
      name: "groq",
      model: SMALL,
      available: true,
      chat: async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        return text("ok");
      },
    };
    const llm = chainLlm("agents", { store, now, specs: [spec(SMALL)], make: () => slow, setupModel: QWEN, paceMaxMs: 120_000 });
    await Promise.all([1, 2, 3].map(() => llm.chat([{ role: "user", content: "x" }], [])));
    expect(maxInFlight).toBe(1);
    // A big request with the minute already full → too long to wait live → the next model answers.
    clearPacingForTests();
    const f = fakes({ [SMALL]: [text("20b")], [QWEN]: [text("qwen")] });
    const two = chainLlm("agents", { store: memoryStore(freshMemory()), now, specs: [spec(SMALL), spec(QWEN)], make: f.make, setupModel: "none", paceMaxMs: 3_000 });
    await two.chat([{ role: "user", content: "x".repeat(28_000) }], [], { maxTokens: 700 }); // ~7.7K tokens
    const r = await two.chat([{ role: "user", content: "x".repeat(4_000) }], [], { maxTokens: 700 });
    expect(r.model).toBe(QWEN);
  });
});

describe("Setup model kept apart, closed at its deadline", () => {
  it("setup uses qwen only, counts as setup (not live budget), and refuses a live model", async () => {
    const f = fakes({ [QWEN]: [text("draft")] });
    const s = setupLlm({ store, now, make: f.make });
    expect(s.model).toBe(QWEN);
    await s.chat([{ role: "user", content: "x" }], []);
    const d = (await fresh()).get(QWEN)!;
    expect([d.setupRequests, d.requests]).toEqual([1, 0]);
    expect((await usageSummary(store)).calls).toBe(0); // the live daily budget isn't touched
    const prev = process.env.SETUP_MODEL;
    process.env.SETUP_MODEL = SMALL;
    try {
      expect(setupLlm({ store, now, make: f.make })).toMatchObject({ available: false, reason: expect.stringMatching(/live model/) });
    } finally {
      if (prev === undefined) delete process.env.SETUP_MODEL;
      else process.env.SETUP_MODEL = prev;
    }
  });
  it("stops on its own at 31 Dec 2026 12:00 IST (before: works; after: closed, mid-run calls refused)", async () => {
    expect(setupDeadline().toISOString()).toBe("2026-12-31T06:30:00.000Z");
    expect(setupDeadlinePassed(new Date("2026-12-31T06:29:59Z"))).toBe(false);
    expect(setupDeadlinePassed(new Date("2026-12-31T06:30:00Z"))).toBe(true);
    const f = fakes({ [QWEN]: [text("x")] });
    t = Date.parse("2026-12-31T06:29:00Z");
    const s = setupLlm({ store, now, make: f.make });
    expect(s.available).toBe(true);
    t = Date.parse("2026-12-31T06:31:00Z");
    await expect(s.chat([{ role: "user", content: "x" }], [])).rejects.toMatchObject({ stopped: true });
    expect(setupLlm({ store, now, make: f.make }).available).toBe(false);
    for (const file of ["scripts/scenario-warm.ts", "scripts/quiz-warm.ts", "scripts/chips-warm.ts"]) expect(readFileSync(file, "utf8")).toMatch(/stopAtDeadline\(/);
  });
  it("a used-up setup day says to retry at the next UTC day, not in 24 hours", async () => {
    await used(QWEN, 100, true);
    t = Date.parse("2026-12-29T23:50:00Z");
    const s = setupLlm({ store, now, make: fakes({ [QWEN]: [text("x")] }).make });
    await expect(s.chat([{ role: "user", content: "x" }], [])).rejects.toMatchObject({ status: 429, retryAfter: 600 });
  });
  it("setup scripts never use a live model", () => {
    for (const file of ["scripts/scenario-warm.ts", "scripts/quiz-warm.ts", "scripts/chips-warm.ts"]) {
      const src = readFileSync(file, "utf8");
      expect(src).not.toMatch(/\bgetLlm\(|\brawLlm\(|gpt-oss-120b|gpt-oss-20b/);
      expect(src).toMatch(/setupLlm\(|scenarioLlm\(/);
    }
    expect(readFileSync("src/lib/server/scenarios.ts", "utf8")).toMatch(/return setupLlm\(\{ audit: "scenario_gen" \}\)/);
  });
});

describe("Same validator and masking for every model", () => {
  it("every model's reply is masked the same in the AI log; qwen's hidden reasoning never reaches the answer", async () => {
    const pii = "Call Ravi on +91 98765 43210 or ravi@example.com.";
    for (const model of [BIG, SMALL, QWEN]) {
      const { llm } = chain("assistant", { [model]: [text(pii)] }, [spec(model)]);
      await llm.chat([{ role: "user", content: "x" }], []);
    }
    const gem = chainLlm("assistant", { store, now, specs: [spec(GEM, "gemini")], make: fakes({ [GEM]: [text(pii)] }).make, setupModel: QWEN });
    await gem.chat([{ role: "user", content: "x" }], []);
    await flushAiAudit();
    const previews = rows().map((r) => r.output_preview);
    expect(new Set(previews).size).toBe(1);
    expect(previews[0]).not.toMatch(/98765|ravi@example/);
    expect(stripThinking("<think>plan the answer</think>\nYou have 2 tasks.")).toBe("You have 2 tasks.");
    expect(stripThinking("<think>cut off mid-thought")).toBe("");
  });
  it("a reply from a backup model goes through the same answer checks (no tool call → rules answer)", async () => {
    const { llm } = chain("assistant", { [BIG]: [limited(600)], [SMALL]: [text("You have 2 tasks.")] });
    const snap = await loadSnapshot(store);
    const me = snap.employees.find((e) => e.id === "emp_sneha")!;
    const reply = await runAssistant("What should I complete this week?", [], { snap, me }, llm);
    expect(reply).toMatchObject({ mode: "offline", reason: expect.stringMatching(/without checking your data/) });
  });
});

describe("Suggested questions cost nothing live while their data is unchanged", () => {
  it("a chip answer is reused only if re-running its tools gives the same data", async () => {
    const snap = await loadSnapshot(store);
    const me = snap.employees.find((e) => e.id === "emp_sneha")!;
    expect(isSuggested("joiner", "what should i complete this week")).toBe(true);
    const tool: ChatResult = { content: null, tool_calls: [{ id: "t", type: "function", function: { name: "get_my_tasks", arguments: "{}" } }], usage: { in: 1, out: 1 } };
    const { llm } = chain("assistant", { [BIG]: [tool, text("You have **3 tasks** this week.")] });
    const reply = await runAssistant(SUGGESTED.joiner[0], [], { snap, me }, llm);
    const entry = chipEntry(reply, { snap, me }, BIG)!;
    expect(entry.model).toBe(BIG);
    expect(chipHit(entry, { snap, me })).toEqual(reply);
    // The data changes → no hit (the next ask goes to a model and refreshes the cache).
    const changed = { ...snap, tasks: snap.tasks.map((x) => (x.employee_id === me.id && x.status !== "completed" ? { ...x, status: "completed" as const } : x)) };
    expect(chipHit(entry, { snap: changed, me })).toBeNull();
  });
  it("chips:warm writes seed-state answers with the setup model and the live route checks the chip cache", () => {
    const src = readFileSync("scripts/chips-warm.ts", "utf8");
    expect(src).toMatch(/loadSnapshot\(memoryStore\(freshMemory\(\)\)\)/);
    expect(src).toMatch(/setupLlm\(/);
    expect(readFileSync("src/app/api/assistant/route.ts", "utf8")).toMatch(/chipHit\(entry, ctx\)/);
  });
});

describe("Control Room headroom", () => {
  it("shows each model's requests/tokens today vs the free-tier limits, setup use, and status", async () => {
    await used(BIG, 100);
    await used(QWEN, 12, true);
    const days = await fresh();
    const h = headroom([{ spec: spec(BIG), role: "Ask Pravah 1st" }, { spec: spec(SMALL), role: "backup" }, { spec: spec(QWEN), role: "setup" }], days, new Date(now()), QWEN);
    expect(h.map((x) => [x.label, x.requests + x.setupRequests, x.requestLimit, x.status])).toEqual([
      ["gpt-oss-120b", 100, 100, "today's requests used up"],
      ["gpt-oss-20b", 0, 100, "available"],
      ["qwen3.8-27b", 12, 100, "kept for setup today"],
    ]);
    expect(h[0].tokenLimit).toBe(200_000);
  });
});

describe("getLlm wiring (real provider code, fetch stubbed)", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
    vi.unstubAllGlobals();
  });
  it("Ask Pravah: 120b daily quota 429 → 20b; agents start at 20b; headers are read", async () => {
    process.env.LLM_PROVIDER = "groq";
    process.env.GROQ_API_KEY = "test-not-a-key";
    for (const k of ["LLM_MODEL", "LLM_MODEL_SMALL", "SETUP_MODEL", "GEMINI_API_KEY"]) delete process.env[k];
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (_u: string, init: { body: string }) => {
      const m = JSON.parse(init.body).model as string;
      asked.push(m);
      if (m === BIG) return new Response('{"error":{"message":"Rate limit reached on requests per day (RPD)","code":"rate_limit_exceeded"}}', { status: 429, headers: { "retry-after": "900" } });
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200, headers: { "x-ratelimit-limit-requests": "100", "x-ratelimit-remaining-requests": "97" } });
    });
    const r = await getLlm("assistant").chat([{ role: "user", content: "hi" }], []);
    expect(r.model).toBe(SMALL);
    expect(asked).toEqual([BIG, SMALL]);
    asked.length = 0;
    await getLlm("agents").chat([{ role: "user", content: "hi" }], []);
    expect(asked).toEqual([SMALL]);
  });
});
