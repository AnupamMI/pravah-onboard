// The assistant loop: the LLM picks tools (only its role's), the server runs them through runTool (role
// re-checked), the LLM words the answer from the results. Guards keep it honest:
//  - no tool call → no data-backed answer → deterministic answer instead;
//  - policy question with nothing grounded → exactly "I don't know — ask {owner}";
//  - several parts, some grounded → each covered part answered with its citation; every uncovered part keeps its
//    own "I don't know — ask {owner}" line (added if the model left it out);
//  - an empty or invalid reply → the chain retries once on the next model (logged in the AI audit), then the rules;
//  - any LLM error / timeout / missing key → deterministic answer with the "AI offline" badge.
import { formatDate } from "../dates";
import type { ChatMessage, LlmProvider } from "./llm-types";
import { withUncoveredParts, type PartResult } from "../docs/grounding";
import { answerOffline, callTool, citationsFrom, type AssistantReply, type Citation, type ToolCall } from "./offline";
import { personScopeRefusal, toolDefinitions, type ToolCtx } from "./tools";

// Token budget (free tiers allow 8K tokens a minute per model): the last 4 turns, 800 characters each, and tool
// results cut at 3,500 characters (~900 tokens) keep a whole question well inside one minute's allowance.
export const ASSISTANT = { MAX_ROUNDS: 4, MAX_HISTORY: 4, MAX_HISTORY_CHARS: 800, MAX_TOOL_RESULT_CHARS: 3500, MAX_TOKENS: 600 } as const;

export interface Turn {
  role: "user" | "assistant";
  content: string;
}

export function systemPrompt(ctx: ToolCtx): string {
  const { me, snap } = ctx;
  return [
    `You are Pravah, the onboarding assistant at AceVector (a fictional company). You are talking to ${me.name}, role: ${me.role}, department: ${me.department}. Today (simulated date) is ${formatDate(snap.today)}.`,
    "Rules:",
    "1. Facts and numbers come ONLY from tool results. Always call a tool before answering anything about tasks, people, health, overdue work, bottlenecks or policies. Never invent, estimate or recalculate numbers — quote them.",
    "2. Policy or 'how do I' questions: call search_docs with the person's whole question. Answer ONLY from the returned passages and name the source title(s) you used, e.g. (Source: Leave policy summary) or (Source: HR-approved FAQ). If grounded is false, or the passages don't answer the question, reply with exactly the if_not_grounded_say text and nothing else.",
    "2b. If search_docs returns parts, answer each part on its own bullet: a part with grounded true from its passages with its source; a part with grounded false with exactly its if_not_grounded_say text. Never answer an uncovered part from general knowledge.",
    "2c. Meeting questions (when is my check-in, 1:1s, missed or double-booked meetings): call get_meetings (with employee when the question names someone) and give the day, time (IST), place and who, exactly as returned. If it returns out_of_scope, reply with exactly its say text and nothing else.",
    "3. You only have the tools offered to this role. If a question needs data this role cannot see, say so briefly and suggest who to ask.",
    "4. Health scores are an early-warning indicator, not a performance judgement — say so whenever you discuss health.",
    "5. Be brief and concrete: one short lead sentence, then at most 6 bullets ('- '). Use **bold** for names and task titles. No headings, no tables.",
    "6. You explain, summarise and draft. You cannot send messages, approve anything or change plans.",
  ].join("\n");
}

export async function runAssistant(question: string, history: Turn[], ctx: ToolCtx, llm: LlmProvider): Promise<AssistantReply> {
  // Another joiner's personal data, outside the asker's scope: a fixed refusal, no search, no model call.
  const refusal = personScopeRefusal(question, ctx);
  if (refusal) return llm.available ? { answer: refusal, mode: "ai", provider: llm.name, tools: [], citations: [] } : { answer: refusal, mode: "offline", reason: llm.reason ?? "No LLM configured", provider: llm.name, tools: [], citations: [] };
  if (!llm.available) return answerOffline(question, ctx, llm.reason ?? "No LLM configured", llm.name);

  const tools: ToolCall[] = [];
  const citations: Citation[] = [];
  const docResults: { grounded: boolean; say?: string; parts?: PartResult[] }[] = [];
  let scopeSay: string | null = null;
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt(ctx) },
    ...history.slice(-ASSISTANT.MAX_HISTORY).map((t) => ({ role: t.role, content: t.content.slice(0, ASSISTANT.MAX_HISTORY_CHARS) }) as ChatMessage),
    { role: "user", content: question },
  ];
  const defs = toolDefinitions(ctx.me.role);

  try {
    for (let round = 0; round < ASSISTANT.MAX_ROUNDS; round++) {
      const res = await llm.chat(messages, defs, { maxTokens: ASSISTANT.MAX_TOKENS, requireAnswer: true });
      if (res.tool_calls.length === 0) {
        const answer = (res.content ?? "").trim();
        if (!answer) return answerOffline(question, ctx, "The model returned an empty answer", llm.name);
        // A refused call (out of the role's scope) counts as checking: the model's "I can't see that" stands.
        if (!tools.some((t) => t.ok || t.denied)) return answerOffline(question, ctx, "The AI answered without checking your data, so the standard answer is shown", llm.name);
        // A meeting question about someone out of scope: the tool's own line, word for word (never another meeting).
        if (scopeSay && tools.filter((t) => t.ok).every((t) => t.name === "get_meetings")) return { answer: scopeSay, mode: "ai", provider: llm.name, tools, citations: [] };
        // Grounding guard: a docs-only answer with nothing grounded must be the plain "I don't know".
        const onlyDocs = tools.filter((t) => t.ok).every((t) => t.name === "search_docs");
        if (onlyDocs && docResults.length && docResults.every((d) => !d.grounded)) {
          return { answer: docResults[docResults.length - 1].say ?? "I don't know — ask your People Partner.", mode: "ai", provider: llm.name, tools, citations: [] };
        }
        // Cite what the answer says it used; if it names no title, cite everything that was retrieved.
        const all = dedupe(citations);
        const named = all.filter((c) => answer.toLowerCase().includes(c.title.toLowerCase()));
        // Partly grounded: the uncovered parts must each say "I don't know — ask {owner}".
        const parts = [...docResults].reverse().find((d) => d.parts)?.parts;
        return { answer: onlyDocs && parts ? withUncoveredParts(answer, { parts }) : answer, mode: "ai", provider: llm.name, tools, citations: named.length ? named : all };
      }
      messages.push({ role: "assistant", content: res.content ?? null, tool_calls: res.tool_calls });
      for (const call of res.tool_calls) {
        let args: unknown = {};
        try {
          args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
        } catch {
          args = {};
        }
        let out = callTool(call.function.name, args, ctx, tools);
        // Models rephrase ("POSH completion timeline"); if their query finds nothing, try the user's own words once.
        if (out.ok && call.function.name === "search_docs" && !(out.result as { grounded: boolean }).grounded && (args as { query?: string }).query !== question) {
          const retry = callTool("search_docs", { query: question }, ctx, tools);
          if (retry.ok && (retry.result as { grounded: boolean }).grounded) out = retry;
        }
        if (out.ok && call.function.name === "get_meetings") {
          const r = out.result as { out_of_scope?: boolean; say?: string };
          scopeSay = r.out_of_scope ? (r.say ?? null) : null;
        }
        if (out.ok && call.function.name === "search_docs") {
          const r = out.result as { grounded: boolean; if_not_grounded_say?: string; parts?: PartResult[] };
          docResults.push({ grounded: r.grounded, say: r.if_not_grounded_say, parts: r.parts });
          citations.push(...citationsFrom(out.result, ctx));
        }
        const content = out.ok ? JSON.stringify(out.result) : JSON.stringify({ error: out.error, not_allowed_for_role: out.denied || undefined });
        messages.push({ role: "tool", tool_call_id: call.id, content: content.slice(0, ASSISTANT.MAX_TOOL_RESULT_CHARS) });
      }
    }
    return answerOffline(question, ctx, "The model needed too many steps", llm.name);
  } catch (e) {
    return answerOffline(question, ctx, `LLM call failed (${(e as Error).message})`, llm.name);
  }
}

function dedupe(c: Citation[]): Citation[] {
  return [...new Map(c.map((x) => [x.title, x])).values()];
}
