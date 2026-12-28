// AI capacity on free tiers: a fallback chain of models, each with its own daily and per-minute limits.
// Pure (no I/O): which models to try, in what order, which to skip today and why, and how long to wait to stay
// under the per-minute limits. The server (src/lib/server/llm.ts) does the calls and keeps the counts.
//
//   Ask Pravah, helpdesk, review:   gpt-oss-120b → gpt-oss-20b → qwen3.8-27b* → Gemini (if GEMINI_API_KEY) → rules
//   agent drafts, gaps, summaries…: gpt-oss-20b → qwen3.8-27b* → Gemini (if GEMINI_API_KEY) → rules
//   * qwen is the setup model (scenario:warm, quiz:warm, chips:warm): live calls skip it on a day setup has used it.
//
// A model is skipped — never retried — once today's requests or tokens are used up, or while a 429's reset is pending.
import type { AiFeature } from "./aiUsage";

export type ProviderName = "groq" | "gemini";
export interface ModelSpec {
  provider: ProviderName;
  model: string;
  /** Short name for the Control Room. */
  label: string;
}

/** Groq free plan, per model (and the Gemini free tier, kept as conservative as Groq's). */
export interface ModelLimits {
  requestsPerDay: number;
  tokensPerDay: number;
  requestsPerMinute: number;
  tokensPerMinute: number;
}
export const FREE_LIMITS: ModelLimits = { requestsPerDay: 100, tokensPerDay: 200_000, requestsPerMinute: 10, tokensPerMinute: 8_000 };

export const DEFAULT_MODELS = {
  main: "openai/gpt-oss-120b",
  small: "openai/gpt-oss-20b",
  setup: "qwen/qwen3.8-27b",
  gemini: "gemini-2.5-flash",
} as const;

/** Setup scripts stop on their own at this time, so the live quotas are fresh on send day. */
export const SETUP_DEADLINE_DEFAULT = "2026-12-30T18:00:00+05:30";
export function setupDeadline(env: string | undefined = process.env.SETUP_DEADLINE): Date {
  const d = new Date(env?.trim() || SETUP_DEADLINE_DEFAULT);
  return Number.isNaN(d.getTime()) ? new Date(SETUP_DEADLINE_DEFAULT) : d;
}
export const setupDeadlinePassed = (now: Date = new Date(), env?: string) => now.getTime() >= setupDeadline(env).getTime();

export type ChainName = "answer" | "light";
/** Ask Pravah (and the other answer-quality features) start at the main model; everything else at the small one. */
export const FEATURE_CHAIN: Record<AiFeature, ChainName> = {
  assistant: "answer",
  anonymous: "answer",
  review: "answer",
  agents: "light",
  insights: "light",
  summaries: "light",
  triage: "light",
  attention: "light",
  expectations: "light",
  quizzes: "light",
};

export interface ChainEnv {
  provider?: string;
  mainModel?: string;
  smallModel?: string;
  setupModel?: string;
  geminiModel?: string;
  hasGroqKey: boolean;
  hasGeminiKey: boolean;
}

export const shortLabel = (model: string) => model.replace(/^(openai|qwen|meta-llama|google)\//, "");

/** The models one feature tries, in order (models without a key are left out). */
export function chainFor(feature: AiFeature, env: ChainEnv): ModelSpec[] {
  const spec = (provider: ProviderName, model: string): ModelSpec => ({ provider, model, label: shortLabel(model) });
  const gemini = env.hasGeminiKey ? [spec("gemini", env.geminiModel || DEFAULT_MODELS.gemini)] : [];
  const provider = env.provider ?? "groq";
  if (provider !== "groq" && provider !== "gemini") return []; // none / not wired: no model is used
  if (provider === "gemini") return gemini;
  if (!env.hasGroqKey) return gemini;
  const main = spec("groq", env.mainModel || DEFAULT_MODELS.main);
  const small = spec("groq", env.smallModel || DEFAULT_MODELS.small);
  const setup = spec("groq", env.setupModel || DEFAULT_MODELS.setup);
  const groq = FEATURE_CHAIN[feature] === "answer" ? [main, small, setup] : [small, setup];
  const seen = new Set<string>();
  return [...groq, ...gemini].filter((m) => (seen.has(m.model) ? false : (seen.add(m.model), true)));
}

/** What we know about one model today (our counts + what the provider last told us). */
export interface ModelDay {
  model: string;
  /** Live requests / tokens today (our count). */
  requests: number;
  tokens: number;
  /** Setup-script requests / tokens today (our count). They use the same provider quota. */
  setupRequests: number;
  setupTokens: number;
  /** A 429 said: don't call before this (ISO). */
  limitedUntil?: string | null;
  /** From the provider's x-ratelimit-* headers on the last reply. */
  remainingRequests?: number | null;
  limitRequests?: number | null;
  lastError?: string | null;
}

export type SkipReason = string;

/** Why a model can't be used right now, or null if it can. */
export function skipReason(spec: ModelSpec, day: ModelDay | undefined, now: Date, opts: { live: boolean; setupModel: string; limits?: ModelLimits }): SkipReason | null {
  const limits = opts.limits ?? FREE_LIMITS;
  const d = day ?? { model: spec.model, requests: 0, tokens: 0, setupRequests: 0, setupTokens: 0 };
  if (d.limitedUntil && Date.parse(d.limitedUntil) > now.getTime()) return `rate-limited until ${hhmm(d.limitedUntil)}`;
  const reqs = d.requests + d.setupRequests;
  if (reqs >= (d.limitRequests ?? limits.requestsPerDay) || d.remainingRequests === 0) return "today's requests used up";
  if (d.tokens + d.setupTokens >= limits.tokensPerDay) return "today's tokens used up";
  if (opts.live && spec.model === opts.setupModel && d.setupRequests > 0) return "kept for setup today";
  return null;
}

/** The chain with a skip reason on each model that can't be used now. */
export function planChain(specs: ModelSpec[], days: Map<string, ModelDay>, now: Date, opts: { live: boolean; setupModel: string; limits?: ModelLimits }) {
  return specs.map((spec) => ({ spec, skip: skipReason(spec, days.get(spec.model), now, opts) }));
}

const hhmm = (iso: string) => new Date(iso).toISOString().slice(11, 16) + " UTC";

// ------------------------------------------------------------------ 429 reset info
/** "14m24s", "1.642s", "2h3m", "250ms" → seconds. */
export function parseDuration(text: string | null | undefined): number | null {
  if (!text) return null;
  const t = text.trim();
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  let total = 0;
  let matched = false;
  for (const [, n, unit] of t.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    matched = true;
    total += Number(n) * (unit === "h" ? 3600 : unit === "m" ? 60 : unit === "ms" ? 0.001 : 1);
  }
  return matched ? total : null;
}

/** When a rate-limited model can be tried again: retry-after, else the request/token reset, else a minute. */
export function limitedUntil(now: Date, info: { retryAfter?: number | null; resetRequests?: string | null; resetTokens?: string | null; dailyExhausted?: boolean }): string {
  const secs = info.retryAfter ?? (info.dailyExhausted ? parseDuration(info.resetRequests) : null) ?? parseDuration(info.resetTokens) ?? parseDuration(info.resetRequests) ?? 60;
  return new Date(now.getTime() + Math.min(24 * 3600, Math.max(1, secs)) * 1000).toISOString();
}

// ------------------------------------------------------------------ pacing (requests and tokens per minute)
/** Rough token count for a request: ~4 characters a token, plus the reply budget. */
export function estimateTokens(text: string, maxTokens = 700): number {
  return Math.ceil(text.length / 4) + maxTokens;
}

export interface Sent {
  at: number;
  tokens: number;
}
/** How long to wait (ms) before sending `tokens` more, to stay under the per-minute limits. 0 = now. */
export function paceDelay(sent: Sent[], now: number, tokens: number, limits: ModelLimits = FREE_LIMITS): number {
  const window = sent.filter((s) => now - s.at < 60_000).sort((a, b) => a.at - b.at);
  let wait = 0;
  if (window.length >= limits.requestsPerMinute) wait = Math.max(wait, window[window.length - limits.requestsPerMinute].at + 60_000 - now);
  let used = window.reduce((s, x) => s + x.tokens, 0);
  if (used + tokens > limits.tokensPerMinute) {
    // Wait until enough of the oldest sends leave the window.
    for (const s of window) {
      used -= s.tokens;
      if (used + tokens <= limits.tokensPerMinute) {
        wait = Math.max(wait, s.at + 60_000 - now);
        break;
      }
    }
    if (used + tokens > limits.tokensPerMinute) wait = Math.max(wait, 60_000); // a single request this big: wait a full window
  }
  return Math.max(0, Math.ceil(wait));
}

// ------------------------------------------------------------------ Control Room headroom
export interface ModelHeadroom {
  model: string;
  label: string;
  provider: ProviderName;
  /** Where it sits: "Ask Pravah 1st", "backup", "setup"… */
  role: string;
  requests: number;
  setupRequests: number;
  requestLimit: number;
  tokens: number;
  tokenLimit: number;
  /** As the provider last reported (null = not called yet today). */
  providerRemainingRequests: number | null;
  status: string;
  ok: boolean;
}

export function headroom(specs: { spec: ModelSpec; role: string }[], days: Map<string, ModelDay>, now: Date, setupModel: string, limits: ModelLimits = FREE_LIMITS): ModelHeadroom[] {
  return specs.map(({ spec, role }) => {
    const d = days.get(spec.model) ?? { model: spec.model, requests: 0, tokens: 0, setupRequests: 0, setupTokens: 0 };
    const skip = skipReason(spec, d, now, { live: true, setupModel, limits });
    return {
      model: spec.model,
      label: spec.label,
      provider: spec.provider,
      role,
      requests: d.requests,
      setupRequests: d.setupRequests,
      requestLimit: d.limitRequests ?? limits.requestsPerDay,
      tokens: d.tokens + d.setupTokens,
      tokenLimit: limits.tokensPerDay,
      providerRemainingRequests: d.remainingRequests ?? null,
      status: skip ?? "available",
      ok: !skip,
    };
  });
}
