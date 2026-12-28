// "Who needs attention" insights (server). Rules pick the joiners, reasons and actions; one batched LLM call
// (LLM_MODEL_SMALL) phrases a one-sentence insight for every joiner whose facts aren't cached yet. Each insight is
// cached per joiner under a hash of its facts, so it is reused until the signals change. Any failure → rules text.
import "server-only";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { parseJsonObject } from "@/lib/agents/insight";
import { whoNeedsAttention } from "@/lib/attention";
import { INSIGHT_SYSTEM_PROMPT, insightFacts, insightKey, insightUserMessage, LlmInsights, rulesInsight, validInsight, type AttentionInsight, type AttentionInsightsResult, type InsightFacts } from "@/lib/attentionInsight";
import { joinersOf } from "@/lib/views";
import { ActionError } from "./actions";
import { cacheGet, cacheSet } from "./ai";
import { getLlm } from "./llm";
import { getStore, loadSnapshot, type Store } from "./store";
import { llmReject } from "@/lib/llmReject";

/** The facts for one manager's "Who needs attention" list, in the list's order. */
export async function attentionFacts(managerId: string, store: Store = getStore()): Promise<InsightFacts[]> {
  const snap = await loadSnapshot(store);
  const mine = joinersOf(snap, (j) => j.manager_id === managerId);
  return whoNeedsAttention(mine).map((a) => insightFacts(a, mine.find((s) => s.joiner.id === a.joiner.id)!));
}

/** One LLM call for all of `facts`; returns only the insights that pass the checks (by joiner id). Throws on a bad reply. */
export async function generateInsights(facts: InsightFacts[], llm: LlmProvider): Promise<Map<string, string>> {
  const res = await llm.chat(
    [
      { role: "system", content: INSIGHT_SYSTEM_PROMPT },
      { role: "user", content: insightUserMessage(facts) },
    ],
    [],
    { json: true, maxTokens: 300 + 160 * facts.length, timeoutMs: 20_000 },
  );
  const p = LlmInsights.safeParse(parseJsonObject(res.content));
  if (!p.success) throw llmReject(res, "The insights didn't match the expected JSON");
  const out = new Map<string, string>();
  for (const f of facts) {
    const text = p.data.insights.find((i) => i.id === f.id)?.text.trim();
    if (text && validInsight(text, f)) out.set(f.id, text);
  }
  if (facts.length && !out.size) llmReject(res, "No insight passed the checks");
  return out;
}

export async function attentionInsights(input: { actorId: string }, store: Store = getStore(), llm: LlmProvider = getLlm("attention", "small")): Promise<AttentionInsightsResult> {
  const snap = await loadSnapshot(store);
  const viewer = snap.employees.find((e) => e.id === input.actorId);
  if (!viewer) throw new ActionError("Unknown person", 404);
  if (viewer.role !== "manager") throw new ActionError("Attention insights are for hiring managers", 403);
  const facts = await attentionFacts(viewer.id, store);

  const insights = new Map<string, AttentionInsight>();
  const misses: InsightFacts[] = [];
  for (const f of facts) {
    const hit = await cacheGet<{ text: string }>(insightKey(f), "attention", store);
    if (hit?.text) insights.set(f.id, { joinerId: f.id, text: hit.text, source: "llm", cached: true });
    else misses.push(f);
  }

  let reason: string | null = null;
  if (misses.length) {
    if (!llm.available) reason = llm.reason ?? "No LLM key set";
    else {
      try {
        const got = await generateInsights(misses, llm);
        for (const f of misses) {
          const text = got.get(f.id);
          if (!text) continue;
          await cacheSet(insightKey(f), "attention", { text }, null, store);
          insights.set(f.id, { joinerId: f.id, text, source: "llm", cached: false });
        }
        if (got.size < misses.length) reason = "Some insights didn't pass the fact check";
      } catch (e) {
        reason = (e as Error).message;
      }
    }
  }

  return {
    insights: facts.map((f) => insights.get(f.id) ?? { joinerId: f.id, text: rulesInsight(f), source: "rules", cached: false }),
    reason,
  };
}

/** quiz:warm: cache every manager's insights (one call per manager with uncached joiners). */
export async function warmAttentionInsights(store: Store, llm: LlmProvider, log: (l: string) => void = () => {}): Promise<{ manager: string; joiners: number; ok: number }[]> {
  const snap = await loadSnapshot(store);
  const out: { manager: string; joiners: number; ok: number }[] = [];
  for (const m of snap.employees.filter((e) => e.role === "manager")) {
    const facts = await attentionFacts(m.id, store);
    if (!facts.length) continue;
    const misses: InsightFacts[] = [];
    for (const f of facts) if (!(await cacheGet(insightKey(f), "attention", store))) misses.push(f);
    let ok = facts.length - misses.length;
    for (let attempt = 1; attempt <= 4 && misses.length && llm.available; attempt++) {
      try {
        const got = await generateInsights(misses, llm);
        for (const f of [...misses]) {
          const text = got.get(f.id);
          if (!text) continue;
          await cacheSet(insightKey(f), "attention", { text }, null, store);
          misses.splice(misses.indexOf(f), 1);
          ok++;
        }
      } catch (e) {
        const msg = (e as Error).message;
        log(`${m.name}: attempt ${attempt} failed (${msg.slice(0, 80)})`);
        if (attempt < 4) await new Promise((r) => setTimeout(r, (/429|rate/i.test(msg) ? 8000 : 2000) * attempt));
      }
    }
    out.push({ manager: m.name, joiners: facts.length, ok });
  }
  return out;
}
