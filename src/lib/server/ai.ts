// AI usage controls (server): daily budget, usage counters, answer cache, per-person limits, anonymous throttle.
// Rules decide what reaches the model; this module decides whether it may, and counts what it cost.
import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { AUDIT_FEATURE_OF, classifyFailure } from "@/lib/aiAudit";
import { AI_LIMITS, BUDGET_REASON, dailyLimit, isFeatureKey, summariseUsage, type AiFeature, type UsageRow, type UsageSummary } from "@/lib/aiUsage";
import type { ChatMessage, ChatOptions, ChatResult, LlmProvider, ToolDef } from "@/lib/assistant/llm-types";
import { recordCacheHit, recordLlmFailure, recordLlmResult } from "./audit";
import { getStore, type Store } from "./store";

/** Budgets and limits run on the real calendar day (UTC), not the simulated demo date. */
export const realDay = (now: Date = new Date()) => now.toISOString().slice(0, 10);

export class BudgetError extends Error {
  budget = true;
  constructor() {
    super(BUDGET_REASON);
  }
}

/** Calls made today across all features. */
export async function callsToday(store: Store = getStore(), day = realDay()): Promise<number> {
  const rows = await store.all<UsageRow>("ai_usage");
  return rows.filter((r) => String(r.day).slice(0, 10) === day && isFeatureKey(r.key)).reduce((s, r) => s + Number(r.calls ?? 0), 0);
}

export async function budgetExhausted(store: Store = getStore(), limit = dailyLimit()): Promise<boolean> {
  return (await callsToday(store)) >= limit;
}

export async function usageSummary(store: Store = getStore()): Promise<UsageSummary> {
  return summariseUsage(await store.all<UsageRow>("ai_usage"), realDay(), dailyLimit());
}

/** Count something without failing the caller (usage is bookkeeping, never a reason to break a feature). */
export async function recordUsage(feature: AiFeature | `user:${string}` | `model:${string}` | `setup:${string}`, delta: Parameters<Store["bumpUsage"]>[2], store: Store = getStore()): Promise<void> {
  try {
    await store.bumpUsage(realDay(), feature, delta);
  } catch (e) {
    console.error("ai usage:", (e as Error).message);
  }
}

/**
 * Wrap a provider: each call first checks the global daily budget (over it → BudgetError, which every caller already
 * treats as "AI offline"), then counts the call, its tokens, and any failure as a fallback — and writes one AI audit
 * row per call (src/lib/server/audit.ts). This is the only place LLM calls are logged.
 */
export function trackLlm(inner: LlmProvider, feature: AiFeature, store: Store = getStore(), limit = dailyLimit()): LlmProvider {
  if (!inner.available) return inner;
  return {
    ...inner,
    async chat(messages: ChatMessage[], tools: ToolDef[], opts?: ChatOptions): Promise<ChatResult> {
      const audited = opts?.audit?.feature ?? AUDIT_FEATURE_OF[feature];
      if ((await callsToday(store)) >= limit) {
        await recordUsage(feature, { fallbacks: 1 }, store);
        recordLlmFailure(audited, inner, messages, "fallback", "daily limit", 0, opts?.audit, store);
        throw new BudgetError();
      }
      const t0 = Date.now();
      try {
        const res = await inner.chat(messages, tools, opts);
        await recordUsage(feature, { calls: 1, tokens_in: res.usage?.in ?? 0, tokens_out: res.usage?.out ?? 0 }, store);
        recordLlmResult(audited, inner, messages, res, Date.now() - t0, opts?.audit, store);
        return res;
      } catch (e) {
        await recordUsage(feature, { calls: 1, fallbacks: 1 }, store);
        const f = classifyFailure(e);
        recordLlmFailure(audited, inner, messages, f.outcome, f.reason, Date.now() - t0, opts?.audit, store);
        throw e;
      }
    },
  };
}

// ------------------------------------------------------------------ cache
interface CacheRow<T> {
  id: string;
  feature: string;
  value: T;
  expires_at: string | null;
  created_at: string;
}

/** A cached value without counting a hit (the caller decides whether it's usable, then calls countCacheHit). */
export async function cachePeek<T>(key: string, store: Store = getStore(), now: Date = new Date()): Promise<T | null> {
  try {
    const row = await store.get<CacheRow<T>>("ai_cache", key);
    if (!row || (row.expires_at && new Date(row.expires_at) <= now)) return null;
    return row.value;
  } catch {
    return null;
  }
}
/** Count a cache hit served after cachePeek (usage + one audit row naming the model that wrote it). */
export async function countCacheHit(feature: AiFeature, value: unknown, model: string | null, store: Store = getStore()): Promise<void> {
  await recordUsage(feature, { cache_hits: 1 }, store);
  recordCacheHit(AUDIT_FEATURE_OF[feature], value, store, model);
}

/** A cached value (null if missing or expired). A hit is counted for the feature. */
export async function cacheGet<T>(key: string, feature: AiFeature, store: Store = getStore(), now: Date = new Date()): Promise<T | null> {
  try {
    const row = await store.get<CacheRow<T>>("ai_cache", key);
    if (!row) return null;
    if (row.expires_at && new Date(row.expires_at) <= now) return null;
    await recordUsage(feature, { cache_hits: 1 }, store);
    recordCacheHit(AUDIT_FEATURE_OF[feature], row.value, store);
    return row.value;
  } catch (e) {
    console.error("ai cache:", (e as Error).message);
    return null;
  }
}

export async function cacheSet<T>(key: string, feature: AiFeature, value: T, ttlHours: number | null, store: Store = getStore(), now: Date = new Date()): Promise<void> {
  try {
    await store.upsert("ai_cache", { id: key, feature, value: value as unknown as Record<string, unknown>, expires_at: ttlHours ? new Date(now.getTime() + ttlHours * 3600_000).toISOString() : null, created_at: now.toISOString() });
  } catch (e) {
    console.error("ai cache:", (e as Error).message);
  }
}

// ------------------------------------------------------------------ per-person limits
/**
 * Uses one of the person's daily calls for `feature`. ok:false once the limit is reached (nothing is counted then).
 * One atomic counter row in the database (ai_usage_take), so the limit holds across serverless instances.
 */
export async function takeUserQuota(actorId: string, feature: AiFeature, limit: number, store: Store = getStore()): Promise<{ ok: boolean; used: number; limit: number }> {
  const key = `user:${actorId}:${feature}`;
  try {
    const n = await store.takeUsage(realDay(), key, limit);
    return n === null ? { ok: false, used: limit, limit } : { ok: true, used: n, limit };
  } catch (e) {
    // Database function not there yet (before migration 018) or unreachable: the older read-then-count path.
    console.error("ai limit:", (e as Error).message);
    const row = await store.get<UsageRow>("ai_usage", `${realDay()}|${key}`).catch(() => null);
    const used = Number(row?.calls ?? 0);
    if (used >= limit) return { ok: false, used, limit };
    await recordUsage(key as `user:${string}`, { calls: 1 }, store);
    return { ok: true, used: used + 1, limit };
  }
}

// ------------------------------------------------------------------ anonymous throttle (database counter, no address stored)
// A daily counter row per network address, in ai_usage (server only), so the limit holds across serverless instances.
// The row key is an HMAC of the address with a salt that changes every day; the salt is derived from a server-only
// secret (never stored in the database), so the table holds no addresses and nothing that maps back to one without
// that secret. Without a server secret (memory mode, one process) the salt is random per process.
const PROCESS_SECRET = randomBytes(32).toString("hex");
const throttleSecret = () => process.env.SUPABASE_SERVICE_ROLE_KEY || PROCESS_SECRET;
const daySalt = (day: string) => createHmac("sha256", throttleSecret()).update(`pravah-anon-throttle|${day}`).digest();
export const anonKey = (address: string | null, day: string) => `anon:${createHmac("sha256", daySalt(day)).update(address ?? "unknown").digest("hex").slice(0, 16)}`;
const fallback = { day: "", counts: new Map<string, number>() };

export async function anonThrottle(address: string | null, limit: number = AI_LIMITS.ANON_SERVER_PER_DAY, now: Date = new Date(), store: Store = getStore()): Promise<{ ok: boolean }> {
  const day = realDay(now);
  const key = anonKey(address, day);
  try {
    return { ok: (await store.takeUsage(day, key, limit)) !== null };
  } catch (e) {
    // Database unreachable (or before migration 018): this instance's own count, as before.
    console.error("anon limit:", (e as Error).message);
    if (fallback.day !== day) {
      fallback.day = day;
      fallback.counts.clear();
    }
    const n = fallback.counts.get(key) ?? 0;
    if (n >= limit) return { ok: false };
    fallback.counts.set(key, n + 1);
    return { ok: true };
  }
}
