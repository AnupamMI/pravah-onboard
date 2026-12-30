// Provider-neutral chat types (OpenAI-style function calling, which Groq and Gemini both speak).
import type { AuditFeature } from "@/lib/aiAudit";
export interface ToolCallMsg {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCallMsg[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface ToolDef {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ChatResult {
  content: string | null;
  tool_calls: ToolCallMsg[];
  /** Tokens in / out, when the provider reports them (AI usage card). */
  usage?: { in: number; out: number };
  /** Which model actually answered (the fallback chain may use a backup). */
  model?: string;
  /** What the provider said about its limits on this reply (x-ratelimit-* headers). */
  limits?: RateInfo;
}

/** A provider's rate-limit headers, as sent (Groq: requests are per day, tokens per minute). */
export interface RateInfo {
  limitRequests?: number | null;
  remainingRequests?: number | null;
  resetRequests?: string | null;
  limitTokens?: number | null;
  remainingTokens?: number | null;
  resetTokens?: string | null;
  retryAfter?: number | null;
}

export interface ChatOptions {
  /** AI audit details for this call (which agent step, which run). The provider ignores it; trackLlm records it. */
  audit?: { feature?: AuditFeature; runId?: string | null; promptVersion?: string; modelFallback?: string };
  maxTokens?: number;
  /** Ask for a JSON object reply (the caller still validates it). */
  json?: boolean;
  /** The reply must be usable: an empty (or raw-markup) reply is rejected in the AI audit and retried once on the
   *  next model in the chain before the caller falls back to the rules. */
  requireAnswer?: boolean;
  /** Longer budget for batch calls (agent drafts). */
  timeoutMs?: number;
}

export interface LlmProvider {
  name: string;
  model: string | null;
  available: boolean;
  /** Why it isn't available (shown next to the "AI offline" badge). Never contains secrets. */
  reason?: string;
  chat(messages: ChatMessage[], tools: ToolDef[], opts?: ChatOptions): Promise<ChatResult>;
}
