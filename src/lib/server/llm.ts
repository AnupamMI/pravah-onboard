// LLM provider wrapper. LLM_PROVIDER = groq | gemini | anthropic | none.
// Both wired providers speak OpenAI-style chat completions with function calling.
// Timeout + one retry. Errors never include the key. No key / "none" / failure → callers fall back ("AI offline").
import "server-only";
import type { ChatMessage, ChatResult, LlmProvider, ToolDef } from "@/lib/assistant/llm-types";

// Models in order of preference. The brief names llama-3.3-70b-versatile; Groq has since retired it, so on
// "model_not_found" we move to the next one and remember it for the life of the server. LLM_MODEL overrides all.
const CONFIG = {
  groq: { url: "https://api.groq.com/openai/v1/chat/completions", keyEnv: "GROQ_API_KEY", models: ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"] },
  gemini: { url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", keyEnv: "GEMINI_API_KEY", models: ["gemini-2.5-flash"] },
} as const;

/** Index of the first model that hasn't reported model_not_found, per provider (module scope = per server). */
const resolved: Record<string, number> = {};

export const LLM_TIMEOUT_MS = 15_000;
/** Longest rate-limit pause worth waiting for before falling back to the rules-based answer. */
const RETRY_AFTER_MAX_S = 4;

function offline(name: string, reason: string): LlmProvider {
  return { name, model: null, available: false, reason, chat: () => Promise.reject(new Error(reason)) };
}

export function getLlm(): LlmProvider {
  const name = (process.env.LLM_PROVIDER ?? "groq").trim().toLowerCase();
  if (name === "none") return offline("none", "LLM_PROVIDER is set to none");
  if (name === "anthropic") return offline("anthropic", "The anthropic adapter isn't wired in this build — use groq or gemini");
  if (!(name in CONFIG)) return offline(name, `Unknown LLM_PROVIDER "${name}"`);
  const cfg = CONFIG[name as keyof typeof CONFIG];
  const key = process.env[cfg.keyEnv];
  if (!key) return offline(name, `${cfg.keyEnv} is not set`);
  const candidates: string[] = process.env.LLM_MODEL?.trim() ? [process.env.LLM_MODEL.trim()] : [...cfg.models];
  const current = () => candidates[Math.min(resolved[name] ?? 0, candidates.length - 1)];

  async function once(messages: ChatMessage[], tools: ToolDef[]): Promise<ChatResult> {
    const model = current();
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, tools: tools.length ? tools : undefined, tool_choice: tools.length ? "auto" : undefined, temperature: 0.1, max_tokens: 700 }),
      signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      const code = /"code"\s*:\s*"([^"]+)"/.exec(body)?.[1];
      if (code === "model_not_found" && (resolved[name] ?? 0) < candidates.length - 1) {
        resolved[name] = (resolved[name] ?? 0) + 1;
        return once(messages, tools); // try the next model in the list
      }
      const retryAfter = Number(res.headers.get("retry-after"));
      throw Object.assign(new Error(`${name} returned ${res.status}${code ? ` (${code})` : ""}`), { status: res.status, retryAfter: Number.isFinite(retryAfter) ? retryAfter : undefined });
    }
    const json = (await res.json()) as { choices?: { message?: { content?: string | null; tool_calls?: ChatResult["tool_calls"] } }[] };
    const msg = json.choices?.[0]?.message;
    if (!msg) throw new Error(`${name} returned no message`);
    return { content: msg.content ?? null, tool_calls: msg.tool_calls ?? [] };
  }

  return {
    name,
    get model() {
      return current();
    },
    available: true,
    async chat(messages, tools) {
      try {
        return await once(messages, tools);
      } catch (e) {
        // One retry for timeouts, rate limits, server errors and malformed tool calls; others fail fast.
        const { status, retryAfter } = e as { status?: number; retryAfter?: number };
        if (status && status < 500 && status !== 429 && !/tool_use_failed/.test((e as Error).message)) throw e;
        if (status === 429) {
          // Free-tier rate limits: wait if the provider asks for a short pause, otherwise fall back now.
          if (retryAfter === undefined || retryAfter > RETRY_AFTER_MAX_S) throw e;
          await new Promise((r) => setTimeout(r, Math.max(250, retryAfter * 1000)));
        }
        return once(messages, tools);
      }
    },
  };
}
