// AI usage controls — shared constants and the usage summary (pure). The server side is src/lib/server/ai.ts.
export const AI_FEATURES = ["assistant", "anonymous", "triage", "agents", "quizzes", "review", "insights", "summaries", "expectations", "attention"] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

export const AI_FEATURE_LABEL: Record<AiFeature, string> = {
  assistant: "Assistant",
  anonymous: "Anonymous answers",
  triage: "Helpdesk agent",
  agents: "Agents",
  quizzes: "Knowledge checks & 1:1 prompts",
  review: "90-day review pack",
  insights: "Document fixes",
  summaries: "2-minute summaries",
  expectations: "Expectation check",
  attention: "Attention insights",
};

export const AI_LIMITS = {
  /** Default global budget of LLM calls per (real) day; AI_DAILY_CALL_LIMIT overrides it. */
  DAILY_CALLS: 600,
  /** Per person per day. */
  ASSISTANT_PER_USER: 20,
  /** Per browser per day (localStorage), plus the server-side throttle below. */
  ANON_PER_BROWSER: 3,
  /** Server throttle per network address per day (database counter, address HMAC'd with a daily salt; offices share addresses, so it's higher). */
  ANON_SERVER_PER_DAY: 10,
  /** Cached document answers live this long. */
  ANSWER_TTL_HOURS: 24,
  /** Cached suggested-question answers (served only while their data is unchanged). Long enough to span send day. */
  CHIP_TTL_HOURS: 24 * 14,
} as const;

export function dailyLimit(env: string | undefined = process.env.AI_DAILY_CALL_LIMIT): number {
  const n = Number(env);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : AI_LIMITS.DAILY_CALLS;
}

/** The reason shown with the "AI offline" badge once the budget is used up. */
export const BUDGET_REASON = "AI offline — daily limit reached. Everything still works with the rules until tomorrow.";

export interface UsageRow {
  id: string;
  day: string;
  key: string;
  calls: number;
  cache_hits: number;
  tokens_in: number;
  tokens_out: number;
  fallbacks: number;
}

export interface UsageSummary {
  day: string;
  limit: number;
  calls: number;
  cacheHits: number;
  /** Cache hits ÷ (cache hits + calls), 0–100. */
  hitRate: number;
  tokensIn: number;
  tokensOut: number;
  fallbacks: number;
  exhausted: boolean;
  byFeature: { feature: AiFeature; label: string; calls: number; cacheHits: number; tokensIn: number; tokensOut: number; fallbacks: number }[];
}

/** ai_usage rows per feature have plain keys; "user:…" (per-person limits), "model:…" and "setup:…" (per-model
 *  counts, src/lib/server/llm.ts) are kept apart so nothing is counted twice. */
export const isFeatureKey = (key: string) => !key.includes(":");

/** Feature rows only (per-person rows are "user:…" and only used for limits). */
export function summariseUsage(rows: UsageRow[], day: string, limit: number): UsageSummary {
  const today = rows.filter((r) => String(r.day).slice(0, 10) === day && isFeatureKey(r.key));
  const sum = (k: keyof UsageRow, list = today) => list.reduce((s, r) => s + Number(r[k] ?? 0), 0);
  const calls = sum("calls");
  const cacheHits = sum("cache_hits");
  return {
    day,
    limit,
    calls,
    cacheHits,
    hitRate: calls + cacheHits ? Math.round((cacheHits / (calls + cacheHits)) * 100) : 0,
    tokensIn: sum("tokens_in"),
    tokensOut: sum("tokens_out"),
    fallbacks: sum("fallbacks"),
    exhausted: calls >= limit,
    byFeature: AI_FEATURES.map((f) => {
      const list = today.filter((r) => r.key === f);
      return { feature: f, label: AI_FEATURE_LABEL[f], calls: sum("calls", list), cacheHits: sum("cache_hits", list), tokensIn: sum("tokens_in", list), tokensOut: sum("tokens_out", list), fallbacks: sum("fallbacks", list) };
    }),
  };
}

/** FNV-1a: a short, stable hash for cache keys (not for security). */
export function hashKey(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}
