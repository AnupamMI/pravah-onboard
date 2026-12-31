// "Recommended for you" (server). Rules pick the items and write the reasons (src/lib/recommend.ts) from data that is
// already stored — knowledge-check questions and answers never leave the server. One batched small-model call may
// reword the joiner's lines; each rewording is cached under a hash of its rules line and used only if it passes the
// checks. AI offline or any failure → the rules wording. Who sees what: the joiner their own, a manager their joiners',
// HR everyone; buddies none (pulses and checks aren't theirs to see).
import "server-only";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { parseJsonObject } from "@/lib/agents/insight";
import { llmReject } from "@/lib/llmReject";
import { LlmRecWhy, recommendFor, recUserMessage, recWhyKey, REC_SYSTEM_PROMPT, validWhy, type AttemptForRec, type Recommendation, type RecommendationsResult } from "@/lib/recommend";
import type { Employee } from "@/lib/types";
import { ActionError } from "./actions";
import { cacheGet, cacheSet } from "./ai";
import { getLlm } from "./llm";
import { pastCohortRows } from "./pastCohort";
import { getStore, loadSnapshot, type Store } from "./store";

/** The joiners whose recommendations this person may see. */
function scopeFor(viewer: Employee, employees: Employee[]): Employee[] {
  const joiners = employees.filter((e) => e.role === "joiner");
  if (viewer.role === "hr") return joiners;
  if (viewer.role === "manager") return joiners.filter((j) => j.manager_id === viewer.id);
  if (viewer.role === "joiner") return joiners.filter((j) => j.id === viewer.id);
  return [];
}

/** The rules recommendations for every joiner in the viewer's scope (no LLM). */
export async function rulesRecommendations(viewerId: string, store: Store = getStore()): Promise<Record<string, Recommendation[]>> {
  const snap = await loadSnapshot(store);
  const viewer = snap.employees.find((e) => e.id === viewerId);
  if (!viewer) throw new ActionError("Unknown person", 404);
  const scope = scopeFor(viewer, snap.employees);
  if (!scope.length) return {};
  const pastCohort = await pastCohortRows(store);
  const attempts = (await store.all<AttemptForRec>("quiz_attempts")).map((a) => ({ ...a, on_date: String(a.on_date).slice(0, 10) }));
  const out: Record<string, Recommendation[]> = {};
  for (const joiner of scope)
    out[joiner.id] = recommendFor({ joiner, employees: snap.employees, today: snap.today, tasks: snap.tasks, activities: snap.activities, documents: snap.documents, attempts, pulses: snap.pulses, feedback: snap.feedback, pastCohort });
  return out;
}

/** One LLM call rewording `items`; returns only the lines that pass validWhy (by cache key). Throws on a bad reply. */
async function reword(items: { key: string; why: string }[], llm: LlmProvider): Promise<Map<string, string>> {
  const res = await llm.chat(
    [
      { role: "system", content: REC_SYSTEM_PROMPT },
      { role: "user", content: recUserMessage(items.map((i) => ({ id: i.key, why: i.why }))) },
    ],
    [],
    { json: true, maxTokens: 200 + 80 * items.length, timeoutMs: 15_000 },
  );
  const p = LlmRecWhy.safeParse(parseJsonObject(res.content));
  if (!p.success) throw llmReject(res, "The reasons didn't match the expected JSON");
  const out = new Map<string, string>();
  for (const i of items) {
    const text = p.data.items.find((x) => x.id === i.key)?.text.trim();
    // An unchanged line passes too (cached, so it isn't asked again); the caller shows it as the rules wording.
    if (text && (text === i.why || validWhy(text, i.why))) out.set(i.key, text);
  }
  if (items.length && !out.size) llmReject(res, "No reason passed the checks");
  return out;
}

export async function recommendations(input: { actorId: string }, store: Store = getStore(), llm: LlmProvider = getLlm("attention", "small")): Promise<RecommendationsResult> {
  const byJoiner = await rulesRecommendations(input.actorId, store);
  // Only the joiner's own page shows the reworded line; managers and HR see the rules reasons.
  const self = byJoiner[input.actorId];
  if (!self?.length) return { byJoiner, reason: null };
  const misses: { key: string; why: string; rec: Recommendation }[] = [];
  for (const r of self) {
    const key = recWhyKey(input.actorId, r);
    const hit = await cacheGet<{ text: string }>(key, "attention", store);
    if (hit?.text === r.why_rules) continue; // the model kept the rules wording: shown as rules, not asked again
    if (hit?.text && validWhy(hit.text, r.why_rules)) Object.assign(r, { why: hit.text, source: "llm" });
    else misses.push({ key, why: r.why_rules, rec: r });
  }
  let reason: string | null = null;
  if (misses.length) {
    if (!llm.available) reason = llm.reason ?? "No LLM key set";
    else {
      try {
        const got = await reword(misses, llm);
        for (const m of misses) {
          const text = got.get(m.key);
          if (!text) continue;
          await cacheSet(m.key, "attention", { text }, null, store);
          if (text !== m.why) Object.assign(m.rec, { why: text, source: "llm" });
        }
        if (got.size < misses.length) reason = "Some reasons didn't pass the check";
      } catch (e) {
        reason = (e as Error).message;
      }
    }
  }
  return { byJoiner, reason };
}
