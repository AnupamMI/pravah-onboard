// Ask the assistant. The asking person is resolved on the server; tools are scoped to their role there.
// Read-only: the assistant never writes, sends or approves anything.
// AI usage: a cached document answer makes no LLM call; each person has a daily limit; past the global daily
// budget everyone gets the rules-based answer with "AI offline — daily limit reached".
import { NextResponse } from "next/server";
import { z } from "zod";
import { AI_LIMITS, BUDGET_REASON } from "@/lib/aiUsage";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import type { AssistantReply } from "@/lib/assistant/offline";
import { runAssistant } from "@/lib/assistant/run";
import { personScopeRefusal } from "@/lib/assistant/tools";
import { answerKey, chipEntry, chipHit, chipKey, isSuggested, type ChipEntry } from "@/lib/assistant/suggested";
import { ActionError } from "@/lib/server/actions";
import { budgetExhausted, cacheGet, cachePeek, cacheSet, countCacheHit, takeUserQuota } from "@/lib/server/ai";
import { recordAssistantTurn, withAiContext } from "@/lib/server/audit";
import { handle, id } from "@/lib/server/http";
import { getLlm } from "@/lib/server/llm";
import { loadSnapshot } from "@/lib/server/store";
import { scopeSnapshot } from "@/lib/snapshotScope";

export const dynamic = "force-dynamic";

const Body = z.object({
  actorId: id,
  question: z.string().trim().min(2, "Ask a question").max(500),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(4000) })).max(12).default([]),
});

const offline = (base: LlmProvider, reason: string): LlmProvider => ({ ...base, available: false, reason });

export async function POST(req: Request) {
  return handle(req, Body, async (b) => {
    const snap = await loadSnapshot();
    const me = snap.employees.find((e) => e.id === b.actorId);
    if (!me) throw new ActionError("Unknown person", 404);
    let llm = getLlm("assistant");

    // Document answers are the same for everyone with this role while the documents don't change: cache them 24 h.
    // Suggested questions (chips) are cached per person, served only while the data behind them is unchanged
    // (src/lib/assistant/suggested.ts). Other personal answers and follow-ups (with history) are never cached.
    // The tools see exactly what /api/state sends this person (src/lib/snapshotScope.ts) — never more.
    const ctx = { snap: scopeSnapshot(snap, me.id), me };
    // Another joiner's data outside this person's scope: the fixed refusal from runAssistant, never a cached answer or quota.
    const refused = personScopeRefusal(b.question, ctx) !== null;
    const key = b.history.length || refused ? null : answerKey(me.role, snap.documents, b.question, snap.faq);
    const chip = !b.history.length && !refused && isSuggested(me.role, b.question) ? chipKey(me.id, b.question) : null;
    // One Langfuse trace per question: its calls share this key; the final (masked) answer closes it.
    const traceKey = `ask_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const turn = (r: AssistantReply, cached = false) => recordAssistantTurn({ traceKey, question: b.question, answer: r.answer, mode: r.mode, reason: r.mode === "offline" ? (r.reason ?? null) : null, cached });
    if (key && llm.available) {
      const hit = await withAiContext({ actorId: me.id, traceKey }, () => cacheGet<AssistantReply>(key, "assistant"));
      if (hit) {
        turn(hit, true);
        return { ...hit, cached: true };
      }
    }
    if (chip && llm.available) {
      const entry = await cachePeek<ChipEntry>(chip);
      const hit = chipHit(entry, ctx);
      if (hit) {
        await withAiContext({ actorId: me.id, traceKey }, () => countCacheHit("assistant", hit.answer, entry?.model ?? null));
        turn(hit, true);
        return { ...hit, cached: true };
      }
    }

    if (llm.available && !refused) {
      if (await budgetExhausted()) llm = offline(llm, BUDGET_REASON);
      else {
        const quota = await takeUserQuota(me.id, "assistant", AI_LIMITS.ASSISTANT_PER_USER);
        if (!quota.ok) llm = offline(llm, `AI offline — you've asked ${quota.limit} questions today, your daily limit. Answers come from the rules until tomorrow.`);
      }
    }
    let answeredBy: string | null = null;
    const seen: LlmProvider = { ...llm, chat: async (m, t, o) => { const r = await llm.chat(m, t, o); answeredBy = r.model ?? llm.model; return r; } };
    const reply = await withAiContext({ actorId: me.id, traceKey }, () => runAssistant(b.question, b.history, ctx, llm.available ? seen : llm));
    turn(reply);
    const docsOnly = reply.tools.length > 0 && reply.tools.every((t) => t.name === "search_docs" && t.ok);
    if (key && reply.mode === "ai" && docsOnly && reply.citations.length) await cacheSet(key, "assistant", reply, AI_LIMITS.ANSWER_TTL_HOURS);
    else if (chip) {
      const entry = chipEntry(reply, ctx, answeredBy);
      if (entry) await cacheSet(chip, "assistant", entry, AI_LIMITS.CHIP_TTL_HOURS);
    }
    return reply;
  }, { read: true });
}

/** Which provider is active (no secrets): lets the UI show "AI offline" before the first question. */
export async function GET() {
  const llm = getLlm("assistant");
  const exhausted = llm.available && (await budgetExhausted().catch(() => false));
  return NextResponse.json({ provider: llm.name, model: llm.model, available: llm.available && !exhausted, reason: exhausted ? BUDGET_REASON : (llm.reason ?? null) });
}
