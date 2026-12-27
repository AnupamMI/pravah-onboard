import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChatMessage, LlmProvider } from "@/lib/assistant/llm-types";
import { insightKey, insightLabel, rulesInsight, validInsight, type InsightFacts } from "@/lib/attentionInsight";
import { addFeedback } from "@/lib/server/actions";
import { attentionFacts, attentionInsights } from "@/lib/server/attentionInsights";
import { getLlm } from "@/lib/server/llm";
import { freshMemory, memoryStore, type Store } from "@/lib/server/store";

function fake(reply: (messages: ChatMessage[]) => string) {
  const state = { calls: 0, last: [] as ChatMessage[] };
  const provider: LlmProvider = {
    name: "fake",
    model: "fake-small",
    available: true,
    async chat(messages) {
      state.calls++;
      state.last = messages;
      return { content: reply(messages), tool_calls: [], usage: { in: 100, out: 20 } };
    },
  };
  return { provider, state };
}

/** Replies with a valid insight for every joiner in the batch. */
const echo = (messages: ChatMessage[]) => {
  const facts = JSON.parse(messages[1].content!.split("<data>")[1].split("</data>")[0]) as InsightFacts[];
  return JSON.stringify({ insights: facts.map((f) => ({ id: f.id, text: `${f.first_name} is at Day ${f.journey_day} — start with the first action below.` })) });
};

let store: Store;
const prevProvider = process.env.LLM_PROVIDER;
beforeEach(() => {
  store = memoryStore(freshMemory());
});
afterEach(() => {
  if (prevProvider === undefined) delete process.env.LLM_PROVIDER;
  else process.env.LLM_PROVIDER = prevProvider;
});

describe("Who needs attention — insights", () => {
  it('falls back to the rules text, labelled "Rules", with LLM_PROVIDER=none', async () => {
    process.env.LLM_PROVIDER = "none";
    const r = await attentionInsights({ actorId: "emp_ananya" }, store, getLlm("attention", "small"));
    const facts = await attentionFacts("emp_ananya", store);
    expect(r.insights.length).toBe(facts.length);
    expect(r.insights.length).toBeGreaterThan(0);
    for (const [i, x] of r.insights.entries()) {
      expect(x.source).toBe("rules");
      expect(insightLabel(x.source)).toBe("Rules");
      expect(x.text).toBe(rulesInsight(facts[i]));
    }
    expect(r.reason).toMatch(/LLM_PROVIDER is set to none/);
  });

  it("the rules text names the joiner, what's done, the top signal, and points at the rule actions", async () => {
    const [aarav] = await attentionFacts("emp_rahul", store);
    expect(rulesInsight(aarav)).toBe("Aarav has finished Technical Training. Biggest open signal: manager feedback missing (expected by Day 21, now Day 28). Start with the first action below.");
    const [sneha] = await attentionFacts("emp_ananya", store);
    expect(rulesInsight(sneha)).toMatch(/^Sneha has finished .+\. Biggest open signal: mandatory \/ compliance overdue \(6 tasks\)\. Start with/);
  });

  it("one batched call for all uncached joiners, then served from cache until the signals change", async () => {
    const { provider, state } = fake(echo);
    const first = await attentionInsights({ actorId: "emp_rahul" }, store, provider);
    expect(state.calls).toBe(1);
    expect(first.insights.every((i) => i.source === "llm" && !i.cached)).toBe(true);
    expect(insightLabel(first.insights[0].source)).toBe("AI insight");

    const again = await attentionInsights({ actorId: "emp_rahul" }, store, provider);
    expect(state.calls).toBe(1);
    expect(again.insights.every((i) => i.cached)).toBe(true);

    // Any change to the facts gives a new key, so a stale insight is never reused.
    const [sneha] = await attentionFacts("emp_ananya", store);
    expect(insightKey({ ...sneha, open_tasks: sneha.open_tasks - 1 })).not.toBe(insightKey(sneha));

    // The manager writes the missing note → Aarav's signals change (he drops off the list) → nothing to phrase, no call.
    await addFeedback({ actorId: "emp_rahul", employeeId: "emp_aarav", kind: "manager_note", rating: 4, text: "Settling in well; good questions in code review." }, store);
    const after = await attentionInsights({ actorId: "emp_rahul" }, store, provider);
    expect(after.insights.find((i) => i.joinerId === "emp_aarav")).toBeUndefined();
    expect(state.calls).toBe(1);
  });

  it("rejects an insight with a number that isn't in the facts, or without the name (rules text instead)", async () => {
    const [aarav] = await attentionFacts("emp_rahul", store);
    expect(validInsight("Aarav's feedback is 9 weeks late.", aarav)).toBe(false);
    expect(validInsight("Your joiner needs a manager note this week, please.", aarav)).toBe(false);
    expect(validInsight("Aarav is fine, but your compliance training is late.", aarav)).toBe(false);
    expect(validInsight("Aarav is settling in; his feedback is late.", aarav)).toBe(false);
    expect(validInsight("Aarav is settling in, but you have 4 overdue tasks.", aarav)).toBe(false);
    expect(validInsight("Aarav's Technical Training is done, but your manager feedback is missing — a short note would clear it.", aarav)).toBe(true);
    const { provider } = fake(() => JSON.stringify({ insights: [{ id: aarav.id, text: "Aarav is 99 days behind — escalate to HR." }] }));
    const r = await attentionInsights({ actorId: "emp_rahul" }, store, provider);
    expect(r.insights[0].source).toBe("rules");
    expect(r.reason).toMatch(/fact check/);
  });

  it("is for hiring managers only, and the LLM sees only the facts (no task list or notes)", async () => {
    await expect(attentionInsights({ actorId: "emp_aarav" }, store, fake(echo).provider)).rejects.toThrow(/hiring managers/);
    const { provider, state } = fake(echo);
    await attentionInsights({ actorId: "emp_ananya" }, store, provider);
    expect(state.last[1].content).not.toMatch(/emp_ananya|text"|answers/);
  });
});
