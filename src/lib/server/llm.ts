// LLM provider wrapper. LLM_PROVIDER = groq | gemini | anthropic | none.
// Both wired providers speak OpenAI-style chat completions with function calling.
// Timeout + one retry. Errors never include the key. No key / "none" / failure → callers fall back ("AI offline").
import "server-only";
import type { AiFeature } from "@/lib/aiUsage";
import type { ChatMessage, ChatOptions, ChatResult, LlmProvider, ToolDef } from "@/lib/assistant/llm-types";
import { trackLlm } from "./ai";

// The model comes from LLM_MODEL. Unset → the provider default below. (Groq retired llama-3.3-70b-versatile,
// which the brief names; openai/gpt-oss-120b is the current default with tool calling.)
const CONFIG = {
  groq: { url: "https://api.groq.com/openai/v1/chat/completions", keyEnv: "GROQ_API_KEY", model: "openai/gpt-oss-120b", small: "openai/gpt-oss-20b" },
  gemini: { url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", keyEnv: "GEMINI_API_KEY", model: "gemini-2.5-flash", small: "gemini-2.5-flash-lite" },
} as const;

export const LLM_TIMEOUT_MS = 15_000;
/** Longest rate-limit pause worth waiting for before falling back to the rules-based answer. */
const RETRY_AFTER_MAX_S = 4;

function offline(name: string, reason: string): LlmProvider {
  return { name, model: null, available: false, reason, chat: () => Promise.reject(new Error(reason)) };
}

/** "small" = LLM_MODEL_SMALL, for triage and classification; "full" = LLM_MODEL, for answers and summaries. */
export type ModelTier = "full" | "small";

/**
 * The provider for one feature. Every call is counted for that feature and stops at the global daily budget
 * (AI_DAILY_CALL_LIMIT) — past it, callers fall back to rules with "AI offline — daily limit reached".
 */
export function getLlm(feature: AiFeature = "assistant", tier: ModelTier = "full", model?: string): LlmProvider {
  return trackLlm(rawLlm(tier, model), feature);
}

/** The live app's main model for the configured provider (LLM_MODEL or the provider default). */
export function liveModel(): string | null {
  const name = (process.env.LLM_PROVIDER ?? "groq").trim().toLowerCase();
  const cfg = CONFIG[name as keyof typeof CONFIG];
  return cfg ? process.env.LLM_MODEL?.trim() || cfg.model : null;
}

/** The provider without usage tracking (scripts such as quiz:warm count nothing against the demo's budget). */
export function rawLlm(tier: ModelTier = "full", modelOverride?: string): LlmProvider {
  const name = (process.env.LLM_PROVIDER ?? "groq").trim().toLowerCase();
  if (name === "none") return offline("none", "LLM_PROVIDER is set to none");
  if (name === "anthropic") return offline("anthropic", "The anthropic adapter isn't wired in this build — use groq or gemini");
  if (!(name in CONFIG)) return offline(name, `Unknown LLM_PROVIDER "${name}"`);
  const cfg = CONFIG[name as keyof typeof CONFIG];
  const key = process.env[cfg.keyEnv];
  if (!key) return offline(name, `${cfg.keyEnv} is not set`);
  const model = modelOverride?.trim() || (tier === "small" ? process.env.LLM_MODEL_SMALL?.trim() || cfg.small : process.env.LLM_MODEL?.trim()) || cfg.model;
  // Reasoning models spend output tokens on thinking; for JSON batch jobs keep that short so the reply isn't cut off.
  // (JSON is requested in the prompt and validated with zod — strict JSON mode rejects whole batches on one slip.)
  const reasoning = name === "groq" && /gpt-oss|qwen3/.test(model);

  async function once(messages: ChatMessage[], tools: ToolDef[], opts: ChatOptions = {}): Promise<ChatResult> {
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, tools: tools.length ? tools : undefined, tool_choice: tools.length ? "auto" : undefined, temperature: 0.1, max_tokens: opts.maxTokens ?? 700, ...(reasoning && opts.json ? { reasoning_effort: "low" } : {}) }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? LLM_TIMEOUT_MS),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      const code = /"code"\s*:\s*"([^"]+)"/.exec(body)?.[1];
      const retryAfter = Number(res.headers.get("retry-after"));
      throw Object.assign(new Error(`${name} returned ${res.status}${code ? ` (${code})` : ""}`), { status: res.status, retryAfter: Number.isFinite(retryAfter) ? retryAfter : undefined });
    }
    const json = (await res.json()) as { choices?: { message?: { content?: string | null; tool_calls?: ChatResult["tool_calls"] } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    const msg = json.choices?.[0]?.message;
    if (!msg) throw new Error(`${name} returned no message`);
    return { content: msg.content ?? null, tool_calls: msg.tool_calls ?? [], usage: { in: json.usage?.prompt_tokens ?? 0, out: json.usage?.completion_tokens ?? 0 } };
  }

  return {
    name,
    model,
    available: true,
    async chat(messages, tools, opts) {
      try {
        return await once(messages, tools, opts);
      } catch (e) {
        // One retry for timeouts, rate limits, server errors and malformed tool calls; others fail fast.
        const { status, retryAfter } = e as { status?: number; retryAfter?: number };
        if (status && status < 500 && status !== 429 && !/tool_use_failed/.test((e as Error).message)) throw e;
        if (status === 429) {
          // Free-tier rate limits: wait if the provider asks for a short pause, otherwise fall back now.
          if (retryAfter === undefined || retryAfter > RETRY_AFTER_MAX_S) throw e;
          await new Promise((r) => setTimeout(r, Math.max(250, retryAfter * 1000)));
        }
        return once(messages, tools, opts);
      }
    },
  };
}
