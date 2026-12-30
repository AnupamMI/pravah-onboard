// LLM providers on free tiers: a fallback chain of models (src/lib/modelChain.ts), each with its own daily and
// per-minute limits. LLM_PROVIDER = groq | gemini | none (anthropic isn't wired in this build).
//   Live features: getLlm(feature) → the feature's chain. Each attempt goes through trackLlm (daily budget, usage,
//   one AI audit row with its model); a model whose day is used up or whose 429 reset is pending is skipped — never
//   retried; calls to one model are queued and paced under its requests/tokens per minute; all models out → the
//   error reaches the feature, which answers from the rules ("AI offline").
//   Setup scripts: setupLlm() — the setup model only (SETUP_MODEL, default qwen/qwen3.8-27b), never a live model,
//   counted separately, and it stops on its own at SETUP_DEADLINE (default 31 Dec 2026 12:00 IST).
// Errors never include a key.
import "server-only";
import type { AiFeature } from "@/lib/aiUsage";
import type { AuditFeature } from "@/lib/aiAudit";
import type { ChatMessage, ChatOptions, ChatResult, LlmProvider, RateInfo, ToolDef } from "@/lib/assistant/llm-types";
import { chainFor, DEFAULT_MODELS, estimateTokens, FREE_LIMITS, headroom, limitedUntil, paceDelay, planChain, setupDeadline, setupDeadlinePassed, shortLabel, skipReason, type ChainEnv, type ModelDay, type ModelHeadroom, type ModelSpec, type ProviderName, type Sent } from "@/lib/modelChain";
import { llmReject } from "@/lib/llmReject";
import { realDay, trackLlm } from "./ai";
import { recordLlmFailure, recordLlmResult } from "./audit";
import { getStore, type Store } from "./store";

const CONFIG = {
  groq: { url: "https://api.groq.com/openai/v1/chat/completions", keyEnv: "GROQ_API_KEY" },
  gemini: { url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", keyEnv: "GEMINI_API_KEY" },
} as const;

export const LLM_TIMEOUT_MS = 15_000;
/** Longest rate-limit pause worth waiting for inside one call (a per-minute blip) before moving on. */
const RETRY_AFTER_MAX_S = 4;
/** Longest a live call waits for its model's per-minute window before trying the next model. */
const LIVE_PACE_MAX_MS = 3_000;
/** Setup scripts wait for the window instead (they're not in a hurry). */
const SETUP_PACE_MAX_MS = 65_000;

function offline(name: string, reason: string): LlmProvider {
  return { name, model: null, available: false, reason, chat: () => Promise.reject(new Error(reason)) };
}

const providerName = () => (process.env.LLM_PROVIDER ?? "groq").trim().toLowerCase();
const keyFor = (p: ProviderName) => process.env[CONFIG[p].keyEnv]?.trim() || null;
export const setupModelName = () => process.env.SETUP_MODEL?.trim() || DEFAULT_MODELS.setup;

export function chainEnv(): ChainEnv {
  return {
    provider: providerName(),
    mainModel: process.env.LLM_MODEL?.trim(),
    smallModel: process.env.LLM_MODEL_SMALL?.trim(),
    setupModel: setupModelName(),
    geminiModel: process.env.GEMINI_MODEL?.trim(),
    hasGroqKey: !!keyFor("groq"),
    hasGeminiKey: !!keyFor("gemini"),
  };
}

/** Why no model can be used at all (no key, provider none…), or null. */
function unavailableReason(): string | null {
  const name = providerName();
  if (name === "none") return "LLM_PROVIDER is set to none";
  if (name === "anthropic") return "The anthropic adapter isn't wired in this build — use groq or gemini";
  if (!(name in CONFIG)) return `Unknown LLM_PROVIDER "${name}"`;
  if (!keyFor(name as ProviderName)) return `${CONFIG[name as ProviderName].keyEnv} is not set`;
  return null;
}

// ------------------------------------------------------------------ one model
const num = (v: string | null) => (v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
function rateInfo(h: Headers): RateInfo {
  return {
    limitRequests: num(h.get("x-ratelimit-limit-requests")),
    remainingRequests: num(h.get("x-ratelimit-remaining-requests")),
    resetRequests: h.get("x-ratelimit-reset-requests"),
    limitTokens: num(h.get("x-ratelimit-limit-tokens")),
    remainingTokens: num(h.get("x-ratelimit-remaining-tokens")),
    resetTokens: h.get("x-ratelimit-reset-tokens"),
    retryAfter: num(h.get("retry-after")),
  };
}
/** Reasoning models may put their thinking in the reply; it's never shown or validated as the answer. */
export function stripThinking(text: string | null): string | null {
  if (text === null) return null;
  return text.replace(/<think>[\s\S]*?<\/think>\s*/g, "").replace(/<think>[\s\S]*$/, "").trim();
}

/** One model, untracked. Timeout + one retry (short rate-limit pauses, server errors, malformed tool calls). */
export function modelProvider(spec: ModelSpec): LlmProvider {
  const cfg = CONFIG[spec.provider];
  const key = keyFor(spec.provider);
  if (!key) return offline(spec.provider, `${cfg.keyEnv} is not set`);
  const { model } = spec;
  const gptOss = spec.provider === "groq" && /gpt-oss/.test(model);
  const qwen = spec.provider === "groq" && /qwen/.test(model);

  async function once(messages: ChatMessage[], tools: ToolDef[], opts: ChatOptions = {}): Promise<ChatResult> {
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        messages,
        tools: tools.length ? tools : undefined,
        tool_choice: tools.length ? "auto" : undefined,
        temperature: 0.1,
        max_tokens: opts.maxTokens ?? 700,
        // Reasoning models spend output tokens on thinking: keep it short for JSON batch jobs; hide qwen's.
        ...(gptOss && opts.json ? { reasoning_effort: "low" } : {}),
        ...(qwen ? { reasoning_format: "hidden" } : {}),
      }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? LLM_TIMEOUT_MS),
    });
    const limits = rateInfo(res.headers);
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      const code = /"code"\s*:\s*"([^"]+)"/.exec(body)?.[1];
      // A daily-quota 429 names requests/tokens per day; a per-minute one names TPM/RPM.
      const daily = res.status === 429 && /per day|\(RPD\)|\(TPD\)|daily/i.test(body);
      throw Object.assign(new Error(`${spec.provider} ${shortLabel(model)} returned ${res.status}${code ? ` (${code})` : ""}`), { status: res.status, retryAfter: limits.retryAfter ?? undefined, limits, daily });
    }
    const json = (await res.json()) as { choices?: { message?: { content?: string | null; tool_calls?: ChatResult["tool_calls"] } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    const msg = json.choices?.[0]?.message;
    if (!msg) throw new Error(`${spec.provider} returned no message`);
    return { content: stripThinking(msg.content ?? null), tool_calls: msg.tool_calls ?? [], usage: { in: json.usage?.prompt_tokens ?? 0, out: json.usage?.completion_tokens ?? 0 }, model, limits };
  }

  return {
    name: spec.provider,
    model,
    available: true,
    async chat(messages, tools, opts) {
      try {
        return await once(messages, tools, opts);
      } catch (e) {
        const { status, retryAfter, daily } = e as { status?: number; retryAfter?: number; daily?: boolean };
        if (status && status < 500 && status !== 429 && !/tool_use_failed/.test((e as Error).message)) throw e;
        if (status === 429) {
          // Only a short per-minute pause is worth waiting for; otherwise the chain moves on now.
          if (daily || retryAfter === undefined || retryAfter > RETRY_AFTER_MAX_S) throw e;
          await new Promise((r) => setTimeout(r, Math.max(250, retryAfter * 1000)));
        }
        return once(messages, tools, opts);
      }
    },
  };
}

// ------------------------------------------------------------------ per-model state (counts + what the provider said)
interface RateRow {
  limitedUntil: string | null;
  remainingRequests: number | null;
  limitRequests: number | null;
  lastError: string | null;
  day: string;
}
const rateId = (model: string) => `ratelimit:${model}`;
const modelKey = (model: string, setup: boolean): `model:${string}` | `setup:${string}` => (setup ? `setup:${model}` : `model:${model}`);
const stateByStore = new WeakMap<Store, { at: number; day: string; days: Map<string, ModelDay> }>();
const STATE_TTL_MS = 3_000;
const blank = (model: string): ModelDay => ({ model, requests: 0, tokens: 0, setupRequests: 0, setupTokens: 0 });

/** Today's state of every model (our counts from ai_usage, the provider's last word from ai_cache). */
export async function modelDays(store: Store = getStore(), now: Date = new Date(), fresh = false): Promise<Map<string, ModelDay>> {
  const day = realDay(now);
  const hit = stateByStore.get(store);
  if (!fresh && hit && hit.day === day && now.getTime() - hit.at < STATE_TTL_MS) return hit.days;
  const days = new Map<string, ModelDay>();
  const get = (m: string) => days.get(m) ?? (days.set(m, blank(m)), days.get(m)!);
  try {
    const rows = await store.all<{ day: string; key: string; calls: number; tokens_in: number; tokens_out: number }>("ai_usage");
    for (const r of rows) {
      if (String(r.day).slice(0, 10) !== day) continue;
      const m = /^(model|setup):(.+)$/.exec(r.key);
      if (!m) continue;
      const d = get(m[2]);
      const tokens = Number(r.tokens_in ?? 0) + Number(r.tokens_out ?? 0);
      if (m[1] === "setup") {
        d.setupRequests += Number(r.calls ?? 0);
        d.setupTokens += tokens;
      } else {
        d.requests += Number(r.calls ?? 0);
        d.tokens += tokens;
      }
    }
    const cache = await store.all<{ id: string; value: RateRow }>("ai_cache");
    for (const c of cache) {
      if (!c.id.startsWith("ratelimit:")) continue;
      const v = c.value;
      const d = get(c.id.slice("ratelimit:".length));
      d.limitedUntil = v.limitedUntil;
      d.lastError = v.lastError;
      // Remaining requests is a daily figure: only trust it from today.
      if (v.day === day) {
        d.remainingRequests = v.remainingRequests;
        d.limitRequests = v.limitRequests;
      }
    }
  } catch (e) {
    console.error("model state:", (e as Error).message);
  }
  stateByStore.set(store, { at: now.getTime(), day, days });
  return days;
}

async function saveRate(store: Store, model: string, patch: Partial<RateRow>, now: Date) {
  try {
    const prev = (await store.get<{ value: RateRow }>("ai_cache", rateId(model)).catch(() => null))?.value;
    const value: RateRow = { limitedUntil: null, remainingRequests: null, limitRequests: null, lastError: null, ...prev, ...patch, day: realDay(now) };
    await store.upsert("ai_cache", { id: rateId(model), feature: "model_limits", value: value as unknown as Record<string, unknown>, expires_at: null, created_at: now.toISOString() });
    const local = stateByStore.get(store)?.days;
    if (local) Object.assign(local.get(model) ?? (local.set(model, blank(model)), local.get(model)!), { limitedUntil: value.limitedUntil, lastError: value.lastError, remainingRequests: value.remainingRequests, limitRequests: value.limitRequests });
  } catch (e) {
    console.error("model state:", (e as Error).message);
  }
}

/** Per-model counts go on the day of the call (never fails the caller). */
async function bump(store: Store, now: Date, key: string, delta: Parameters<Store["bumpUsage"]>[2]) {
  try {
    await store.bumpUsage(realDay(now), key, delta);
  } catch (e) {
    console.error("model usage:", (e as Error).message);
  }
}

/** Count one finished call against its model (live or setup) and remember the provider's headers. */
async function noteSuccess(store: Store, spec: ModelSpec, res: ChatResult, setup: boolean, now: Date) {
  const tokensIn = res.usage?.in ?? 0;
  const tokensOut = res.usage?.out ?? 0;
  await bump(store, now, modelKey(spec.model, setup), { calls: 1, tokens_in: tokensIn, tokens_out: tokensOut });
  const local = stateByStore.get(store)?.days;
  if (local) {
    const d = local.get(spec.model) ?? (local.set(spec.model, blank(spec.model)), local.get(spec.model)!);
    if (setup) {
      d.setupRequests++;
      d.setupTokens += tokensIn + tokensOut;
    } else {
      d.requests++;
      d.tokens += tokensIn + tokensOut;
    }
  }
  const l = res.limits;
  if (l && (l.remainingRequests != null || l.limitRequests != null)) await saveRate(store, spec.model, { limitedUntil: null, remainingRequests: l.remainingRequests ?? null, limitRequests: l.limitRequests ?? null, lastError: null }, now);
}

/** A 429: skip this model until its reset. */
async function noteRateLimited(store: Store, spec: ModelSpec, e: unknown, setup: boolean, now: Date) {
  const err = e as { retryAfter?: number; limits?: RateInfo; daily?: boolean; message?: string };
  const until = limitedUntil(now, { retryAfter: err.retryAfter ?? err.limits?.retryAfter, resetRequests: err.limits?.resetRequests, resetTokens: err.limits?.resetTokens, dailyExhausted: err.daily });
  await bump(store, now, modelKey(spec.model, setup), { fallbacks: 1 });
  await saveRate(store, spec.model, { limitedUntil: until, lastError: String(err.message ?? "429").slice(0, 120), ...(err.daily ? { remainingRequests: 0 } : {}) }, now);
}

export const isRateLimited = (e: unknown) => (e as { status?: number } | null)?.status === 429;
/** Errors worth trying the next model for: rate limits and provider-side failures. (Timeouts and the daily AI budget
 *  go straight to the rules: stacking 15-second waits would hang the page.) */
const tryNext = (e: unknown) => {
  const s = (e as { status?: number } | null)?.status;
  return !(e as { budget?: boolean }).budget && (s === 429 || (typeof s === "number" && s >= 500));
};

/** Why a reply can't be used as an answer (requireAnswer), or null: no tool call and no text, or raw tool-call markup. */
export function invalidReply(res: Pick<ChatResult, "content" | "tool_calls">): string | null {
  if (res.tool_calls.length) return null;
  const text = (res.content ?? "").trim();
  if (!text) return "empty answer";
  if (/<\/?(function|tool_call)\b|^\{\s*"(name|tool)"\s*:/.test(text)) return "invalid answer (raw tool-call text)";
  return null;
}

// ------------------------------------------------------------------ pacing: one queue per model
const pacers = new Map<string, { sent: Sent[]; tail: Promise<void> }>();
export const clearPacingForTests = () => pacers.clear();
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let sleepImpl = realSleep;
export function setSleepForTests(fn: ((ms: number) => Promise<void>) | null) {
  sleepImpl = fn ?? realSleep;
}

/** Wait for a slot on `model` (calls to one model never go out in parallel). ok:false = the wait would exceed maxWait. */
async function acquire(model: string, tokens: number, maxWaitMs: number, now: () => number): Promise<{ ok: boolean; release: () => void }> {
  const p = pacers.get(model) ?? (pacers.set(model, { sent: [], tail: Promise.resolve() }), pacers.get(model)!);
  let release!: () => void;
  const mine = new Promise<void>((r) => (release = r));
  const before = p.tail;
  p.tail = before.then(() => mine);
  await before;
  const wait = paceDelay(p.sent, now(), tokens);
  if (wait > maxWaitMs) {
    release();
    return { ok: false, release: () => undefined };
  }
  if (wait > 0) await sleepImpl(wait);
  p.sent = p.sent.filter((s) => now() - s.at < 60_000);
  p.sent.push({ at: now(), tokens });
  return { ok: true, release };
}
const sizeOf = (messages: ChatMessage[], tools: ToolDef[]) =>
  messages.reduce((n, m) => n + (m.content?.length ?? 0) + ("tool_calls" in m && m.tool_calls ? JSON.stringify(m.tool_calls).length : 0), 0) + (tools.length ? JSON.stringify(tools).length : 0);
const estimate = (messages: ChatMessage[], tools: ToolDef[], maxTokens?: number) => estimateTokens(" ".repeat(Math.min(sizeOf(messages, tools), 200_000)), maxTokens);

// ------------------------------------------------------------------ the live chain
export class ChainExhausted extends Error {
  status = 429;
  constructor(public skipped: string[]) {
    super(`AI offline — every model is busy or used up today (${skipped.join("; ")})`);
  }
}

export interface ChainDeps {
  store?: Store;
  now?: () => number;
  /** Build the provider for one model (tests swap in fakes). */
  make?: (spec: ModelSpec) => LlmProvider;
  specs?: ModelSpec[];
  setupModel?: string;
  paceMaxMs?: number;
}

/**
 * The feature's chain as one provider. Tries each model in order, skipping (with the reason noted on the next
 * model's audit row) any that is used up today, rate-limited, kept for setup, or too busy this minute.
 */
export function chainLlm(feature: AiFeature, deps: ChainDeps = {}): LlmProvider {
  const why = deps.specs ? null : unavailableReason();
  const specs = deps.specs ?? chainFor(feature, chainEnv());
  const name = specs[0]?.provider ?? providerName();
  if (why || !specs.length) return offline(name, why ?? "No model is configured");
  const now = deps.now ?? Date.now;
  const setupModel = deps.setupModel ?? setupModelName();
  const make = deps.make ?? modelProvider;
  let tracked: Map<string, LlmProvider> | null = null;
  return {
    name,
    model: specs[0].model,
    available: true,
    async chat(messages, tools, opts) {
      const store = deps.store ?? getStore();
      tracked ??= new Map(specs.map((s) => [s.model, trackLlm(make(s), feature, store)]));
      const days = await modelDays(store, new Date(now()));
      const skipped: string[] = [];
      const plan = planChain(specs, days, new Date(now()), { live: true, setupModel });
      const tokens = estimate(messages, tools, opts?.maxTokens);
      let attempted = false;
      let invalid: string | null = null;
      for (const { spec, skip } of plan) {
        if (skip) {
          skipped.push(`${spec.label}: ${skip}`);
          continue;
        }
        const slot = await acquire(spec.model, tokens, deps.paceMaxMs ?? LIVE_PACE_MAX_MS, now);
        if (!slot.ok) {
          skipped.push(`${spec.label}: busy this minute`);
          continue;
        }
        const note = skipped.length ? `backup model — ${skipped.join("; ")}` : undefined;
        attempted = true;
        try {
          const res = await tracked.get(spec.model)!.chat(messages, tools, { ...opts, audit: { ...opts?.audit, ...(note ? { modelFallback: note } : {}) } });
          await noteSuccess(store, spec, res, false, new Date(now()));
          const bad = opts?.requireAnswer ? invalidReply(res) : null;
          if (bad) {
            // Marked in the AI audit (validated_reject + reason); retried once on the next model, then the rules.
            llmReject(res, invalid ? `${bad} — after a retry, the rules answer` : `${bad} — retrying on the next model`);
            if (invalid) throw new Error(`The model returned an ${bad}, also after a retry on the next model`);
            invalid = bad;
            skipped.push(`${spec.label}: ${bad}`);
            continue;
          }
          return { ...res, model: spec.model };
        } catch (e) {
          if (isRateLimited(e)) await noteRateLimited(store, spec, e, false, new Date(now()));
          if (!tryNext(e)) throw e;
          skipped.push(`${spec.label}: ${isRateLimited(e) ? "rate-limited (429)" : `error ${(e as { status?: number }).status}`}`);
        } finally {
          slot.release();
        }
      }
      // Nothing answered. If no model was even called, one audit row says why.
      if (invalid) throw new Error(`The model returned an ${invalid} and no other model was free to retry`);
      const err = new ChainExhausted(skipped);
      if (!attempted) recordLlmFailure(opts?.audit?.feature ?? "assistant", { model: null }, messages, "fallback", err.message.slice(0, 200), 0, opts?.audit, store);
      throw err;
    },
  };
}

/**
 * The provider for one live feature: its chain (Ask Pravah from the main model, the rest from the small one).
 * `_tier` is kept for older callers and ignored — the feature decides. `model` pins one model (tracked, no chain).
 */
export function getLlm(feature: AiFeature = "assistant", _tier?: "full" | "small", model?: string): LlmProvider {
  if (model) {
    const why = unavailableReason();
    if (why) return offline(providerName(), why);
    return trackLlm(modelProvider({ provider: providerName() as ProviderName, model, label: shortLabel(model) }), feature);
  }
  return chainLlm(feature);
}

/** The live app's main model (LLM_MODEL or the default). */
export function liveModel(): string | null {
  const name = providerName();
  if (name === "gemini") return process.env.GEMINI_MODEL?.trim() || DEFAULT_MODELS.gemini;
  return name in CONFIG ? process.env.LLM_MODEL?.trim() || DEFAULT_MODELS.main : null;
}

// ------------------------------------------------------------------ setup scripts
export class SetupStopped extends Error {
  status = 429;
  retryAfter = 24 * 3600;
  stopped = true;
}

/**
 * Setup scripts (scenario:warm, quiz:warm, chips:warm): the setup model only — never a live model, so the live
 * quotas are untouched. Not counted against the live daily budget; counted per model as "setup" (so live calls skip
 * this model today). Paced, never retried past its limits, and stops at SETUP_DEADLINE.
 */
export function setupLlm(opts: { audit?: AuditFeature; store?: Store; now?: () => number; make?: (spec: ModelSpec) => LlmProvider } = {}): LlmProvider {
  const model = setupModelName();
  const env = chainEnv();
  const name = providerName();
  const now = opts.now ?? Date.now;
  if (setupDeadlinePassed(new Date(now()))) return offline(name, `Setup is closed — it stopped at ${setupDeadline().toISOString()} so the live quotas are fresh`);
  const live = [env.mainModel || DEFAULT_MODELS.main, env.smallModel || DEFAULT_MODELS.small];
  if (live.includes(model)) return offline(name, `Refusing to run setup on a live model (${model}) — set SETUP_MODEL to a separate one`);
  const why = opts.make ? null : unavailableReason();
  if (why) return offline(name, why);
  const spec: ModelSpec = { provider: name === "gemini" ? "gemini" : "groq", model, label: shortLabel(model) };
  const inner = (opts.make ?? modelProvider)(spec);
  return {
    name: inner.name,
    model,
    available: inner.available,
    reason: inner.reason,
    async chat(messages, tools, o) {
      const store = opts.store ?? getStore();
      if (setupDeadlinePassed(new Date(now()))) throw new SetupStopped(`Setup stopped at its deadline (${setupDeadline().toISOString()})`);
      const days = await modelDays(store, new Date(now()));
      const skip = skipReason(spec, days.get(model), new Date(now()), { live: false, setupModel: model });
      if (skip) {
        const until = days.get(model)?.limitedUntil;
        // Wait for the 429's reset if there is one; a used-up day frees at the next UTC day (our counts are per UTC day).
        const pending = until && Date.parse(until) > now() ? Date.parse(until) : null;
        const nextDay = Date.parse(`${realDay(new Date(now() + 86_400_000))}T00:00:00Z`);
        throw Object.assign(new Error(`${spec.label}: ${skip}`), { status: 429, retryAfter: Math.max(1, Math.round(((pending ?? nextDay) - now()) / 1000)) });
      }
      const slot = await acquire(model, estimate(messages, tools, o?.maxTokens), SETUP_PACE_MAX_MS, now);
      const t0 = now();
      try {
        const res = await inner.chat(messages, tools, o);
        await noteSuccess(store, spec, res, true, new Date(now()));
        if (opts.audit) recordLlmResult(opts.audit, { model }, messages, res, now() - t0, o?.audit, store);
        return { ...res, model };
      } catch (e) {
        if (isRateLimited(e)) await noteRateLimited(store, spec, e, true, new Date(now()));
        if (opts.audit) recordLlmFailure(opts.audit, { model }, messages, isRateLimited(e) ? "fallback" : "error", String((e as Error).message).slice(0, 120), now() - t0, o?.audit, store);
        throw e;
      } finally {
        slot.release();
      }
    },
  };
}

// ------------------------------------------------------------------ Control Room
/** Every model in use, with real headroom (today's requests/tokens vs the free-tier limits). */
export async function modelHeadroom(store: Store = getStore(), now: Date = new Date()): Promise<ModelHeadroom[]> {
  const env = chainEnv();
  const roles = new Map<string, { spec: ModelSpec; role: string[] }>();
  const add = (s: ModelSpec, role: string) => (roles.get(s.model) ?? (roles.set(s.model, { spec: s, role: [] }), roles.get(s.model)!)).role.push(role);
  chainFor("assistant", env).forEach((s, i) => add(s, i === 0 ? "Ask Pravah 1st" : `Ask Pravah backup ${i}`));
  chainFor("agents", env).forEach((s, i) => add(s, i === 0 ? "drafts & summaries 1st" : `drafts backup ${i}`));
  const setup = setupModelName();
  if (env.hasGroqKey) add({ provider: "groq", model: setup, label: shortLabel(setup) }, "setup scripts");
  return headroom([...roles.values()].map((x) => ({ spec: x.spec, role: x.role.join(" · ") })), await modelDays(store, now, true), now, setup, FREE_LIMITS);
}
