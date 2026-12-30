import { beforeAll, describe, expect, it } from "vitest";
import { computeHealth } from "@/lib/health";
import { freshMemory, loadSnapshot, memoryStore } from "@/lib/server/store";
import { overdueTasks } from "@/lib/rules";
import type { Snapshot } from "@/lib/types";
import type { ChatMessage, LlmProvider, ToolDef } from "./llm-types";
import { answerOffline, routeIntent } from "./offline";
import { runAssistant } from "./run";
import { canUseTool, runTool, ToolDenied, toolDefinitions, ToolInputError, toolsFor, type ToolCtx } from "./tools";

let snap: Snapshot;
beforeAll(async () => {
  snap = await loadSnapshot(memoryStore(freshMemory()));
});
const ctx = (id: string): ToolCtx => ({ snap, me: snap.employees.find((e) => e.id === id)! });
const SNEHA = "emp_sneha";
const ANANYA = "emp_ananya"; // manages Sneha + Rohan
const MEERA = "emp_meera"; // HR

describe("tool permissions (server-side)", () => {
  it("a joiner is offered only joiner tools", () => {
    expect(toolsFor("joiner")).toEqual(["get_my_tasks", "get_my_journey", "get_overdue", "get_meetings", "search_docs"]);
    expect(toolDefinitions("joiner").map((d) => d.function.name)).not.toContain("get_bottlenecks");
  });

  it.each(["get_team_status", "get_health", "get_bottlenecks"])("a joiner can never run %s, even if asked to", (tool) => {
    expect(canUseTool("joiner", tool)).toBe(false);
    expect(() => runTool(tool, tool === "get_health" ? { employee: "Sneha" } : {}, ctx(SNEHA))).toThrow(ToolDenied);
  });

  it("a joiner cannot widen get_overdue to team or org", () => {
    expect(() => runTool("get_overdue", { scope: "team" }, ctx(SNEHA))).toThrow(ToolDenied);
    expect(() => runTool("get_overdue", { scope: "org" }, ctx(SNEHA))).toThrow(ToolDenied);
  });

  it("a manager cannot see org-wide overdue or bottlenecks", () => {
    expect(() => runTool("get_overdue", { scope: "org" }, ctx(ANANYA))).toThrow(ToolDenied);
    expect(() => runTool("get_bottlenecks", {}, ctx(ANANYA))).toThrow(ToolDenied);
  });

  it("a manager can read health only for their own joiners", () => {
    expect(() => runTool("get_health", { employee: "Aarav" }, ctx(ANANYA))).toThrow(ToolDenied);
    const r = runTool("get_health", { employee: "Sneha" }, ctx(ANANYA)) as { score: number };
    const sneha = snap.employees.find((e) => e.id === SNEHA)!;
    expect(r.score).toBe(computeHealth(sneha, snap.tasks.filter((t) => t.employee_id === SNEHA), snap.feedback, snap.today, snap.quiz_attempts, snap.pulses).score);
  });

  it("rejects unknown tools and bad input", () => {
    expect(() => runTool("delete_everything", {}, ctx(MEERA))).toThrow(ToolInputError);
    expect(() => runTool("search_docs", { query: "" }, ctx(MEERA))).toThrow(ToolInputError);
  });
});

describe("tool results come from the rules", () => {
  it("get_my_tasks lists only the joiner's own open tasks, most urgent first", () => {
    const r = runTool("get_my_tasks", { week: true }, ctx(SNEHA)) as { to_complete: { status: string; owner: string }[]; overdue_count: number };
    expect(r.to_complete.length).toBeGreaterThan(0);
    expect(r.to_complete.every((t) => t.owner === "Sneha Iyer")).toBe(true);
    expect(r.to_complete[0].status).toMatch(/^overdue/);
  });

  it("get_team_status shows a manager only their joiners", () => {
    const r = runTool("get_team_status", {}, ctx(ANANYA)) as { joiners: { name: string }[]; needs_attention: { name: string }[] };
    expect(r.joiners.map((j) => j.name).sort()).toEqual(["Rohan Gupta", "Sneha Iyer"]);
    expect(r.needs_attention[0].name).toBe("Sneha Iyer");
  });

  it("get_bottlenecks totals match the overdue rule", () => {
    const r = runTool("get_bottlenecks", {}, ctx(MEERA)) as { overdue_total: number };
    const joinerIds = new Set(snap.employees.filter((e) => e.role === "joiner").map((e) => e.id));
    expect(r.overdue_total).toBe(overdueTasks(snap.tasks.filter((t) => joinerIds.has(t.employee_id)), snap.today).length);
  });
});

describe("required questions, rules-based (no LLM)", () => {
  it('joiner: "What should I complete this week?"', () => {
    const r = answerOffline("What should I complete this week?", ctx(SNEHA), "test");
    expect(r.tools[0]).toMatchObject({ name: "get_my_tasks", ok: true });
    expect(r.answer).toMatch(/complete these \d+ task/);
    expect(r.mode).toBe("offline");
  });

  it('manager: "Who needs attention?"', () => {
    const r = answerOffline("Who needs attention?", ctx(ANANYA), "test");
    expect(r.tools[0].name).toBe("get_team_status");
    expect(r.answer).toContain("Sneha Iyer");
    expect(r.answer).toContain("not a performance judgement");
  });

  it('HR: "Where are the onboarding bottlenecks?"', () => {
    const r = answerOffline("Where are the onboarding bottlenecks?", ctx(MEERA), "test");
    expect(r.tools[0].name).toBe("get_bottlenecks");
    expect(r.answer).toMatch(/tasks are overdue/);
    expect(r.answer).toMatch(/By department/);
  });

  it("a joiner asking about bottlenecks is refused by the server, and says so", () => {
    const r = answerOffline("Where are the onboarding bottlenecks?", ctx(SNEHA), "test");
    expect(r.tools[0]).toMatchObject({ name: "get_bottlenecks", ok: false, denied: true });
    expect(r.answer).toMatch(/outside what your role can see/);
  });

  it("policy answers cite the document; unknown policies say who to ask", () => {
    const yes = answerOffline("When is POSH training due?", ctx(SNEHA), "test");
    expect(yes.citations.map((c) => c.title)).toContain("POSH overview");
    expect(yes.answer).toContain("Day 7");
    const no = answerOffline("What is the maternity leave policy?", ctx(SNEHA), "test");
    expect(no.answer).toBe("I don't know — ask Meera Joshi (People Partner).");
    expect(no.citations).toEqual([]);
  });

  it("routes a named health question for managers", () => {
    expect(routeIntent("How is Sneha doing?", "manager", ctx(ANANYA))).toEqual({ tool: "get_health", args: { employee: "Sneha Iyer" } });
  });
});

// ------------------------------------------------------------------ the LLM loop, with a scripted fake model
type Step = { tools?: { name: string; args: unknown }[]; content?: string } | Error;
function fakeLlm(steps: Step[], seen: { defs?: ToolDef[]; messages?: ChatMessage[] } = {}): LlmProvider {
  let i = 0;
  return {
    name: "fake",
    model: "fake-1",
    available: true,
    async chat(messages, defs) {
      seen.defs = defs;
      seen.messages = messages;
      const step = steps[i++];
      if (step instanceof Error) throw step;
      return { content: step?.content ?? null, tool_calls: (step?.tools ?? []).map((t, n) => ({ id: `c${i}${n}`, type: "function", function: { name: t.name, arguments: JSON.stringify(t.args) } })) };
    },
  };
}

describe("assistant loop with an LLM", () => {
  it("uses the model's wording when it answered from a tool", async () => {
    const seen: { defs?: ToolDef[] } = {};
    const r = await runAssistant("Who needs attention?", [], ctx(ANANYA), fakeLlm([{ tools: [{ name: "get_team_status", args: {} }] }, { content: "**Sneha Iyer** needs attention." }], seen));
    expect(r).toMatchObject({ mode: "ai", answer: "**Sneha Iyer** needs attention." });
    expect(seen.defs!.map((d) => d.function.name)).not.toContain("get_bottlenecks");
  });

  it("refuses a manager/HR tool requested by the model in a joiner session", async () => {
    const seen: { messages?: ChatMessage[] } = {};
    const r = await runAssistant("Show me the bottlenecks", [], ctx(SNEHA), fakeLlm([{ tools: [{ name: "get_bottlenecks", args: {} }] }, { tools: [{ name: "get_my_tasks", args: {} }] }, { content: "I can only see your own tasks." }], seen));
    expect(r.tools[0]).toMatchObject({ name: "get_bottlenecks", ok: false, denied: true });
    const toolMsg = seen.messages!.find((m) => m.role === "tool")!;
    expect(toolMsg.content).toContain("not_allowed_for_role");
    expect(toolMsg.content).not.toContain("overdue_by_department");
  });

  it("falls back to the rules-based answer when the model fails", async () => {
    const r = await runAssistant("What should I complete this week?", [], ctx(SNEHA), fakeLlm([new Error("timeout")]));
    expect(r.mode).toBe("offline");
    expect(r.reason).toMatch(/LLM call failed/);
    expect(r.answer).toMatch(/complete these/);
  });

  it("falls back when no LLM is configured", async () => {
    const off: LlmProvider = { name: "none", model: null, available: false, reason: "LLM_PROVIDER is set to none", chat: () => Promise.reject(new Error("off")) };
    const r = await runAssistant("Who needs attention?", [], ctx(ANANYA), off);
    expect(r).toMatchObject({ mode: "offline", reason: "LLM_PROVIDER is set to none" });
    expect(r.answer).toContain("Sneha Iyer");
  });

  it("does not trust an answer given without checking any data", async () => {
    const r = await runAssistant("Who needs attention?", [], ctx(ANANYA), fakeLlm([{ content: "Everyone is fine!" }]));
    expect(r.mode).toBe("offline");
    expect(r.answer).toContain("Sneha Iyer");
  });

  it("replaces an invented policy answer with \"I don't know — ask …\" when nothing was grounded", async () => {
    const r = await runAssistant("What is the maternity leave policy?", [], ctx(SNEHA), fakeLlm([{ tools: [{ name: "search_docs", args: { query: "maternity leave" } }] }, { content: "You get 26 weeks of maternity leave." }]));
    expect(r.answer).toBe("I don't know — ask Meera Joshi (People Partner).");
    expect(r.citations).toEqual([]);
  });

  it("retries a rephrased doc search with the user's own words and cites the source", async () => {
    const r = await runAssistant("When is POSH training due?", [], ctx(SNEHA), fakeLlm([{ tools: [{ name: "search_docs", args: { query: "POSH xyzzy" } }] }, { content: "By Day 7 (Source: POSH overview)." }]));
    expect(r.tools.filter((t) => t.name === "search_docs")).toHaveLength(2);
    expect(r.citations.map((c) => c.title)).toEqual(["POSH overview"]); // only what the answer named
  });
});

describe("questions about another person outside the asker's scope get the role-worded refusal", () => {
  const offlineLlm: LlmProvider = { name: "none", model: null, available: false, reason: "off", chat: () => Promise.reject(new Error("off")) };
  const neverCalled: LlmProvider = { name: "groq", model: "m", available: true, chat: () => Promise.reject(new Error("the model must not be called")) };
  it("joiner → only themselves, for health, tasks, feedback and pulses alike (never “ask Security team”)", async () => {
    for (const q of ["What is Rohan's health score?", "Is Rohan behind on his tasks?", "What feedback did Rohan get?", "What was Rohan's pulse this week?"]) {
      const r = answerOffline(q, ctx(SNEHA), "off");
      expect(r.answer, q).toBe("I can only answer about you — for Rohan, ask your manager or HR.");
      expect(r.citations).toEqual([]);
      expect((await runAssistant(q, [], ctx(SNEHA), neverCalled)).answer, q).toBe("I can only answer about you — for Rohan, ask your manager or HR.");
    }
    // A fixed rule answered on purpose: mode "rules", whether the AI is on or off (no "AI offline" badge).
    expect((await runAssistant("What is Rohan's health score?", [], ctx(SNEHA), offlineLlm)).mode).toBe("rules");
    expect((await runAssistant("What is Rohan's health score?", [], ctx(SNEHA), neverCalled)).mode).toBe("rules");
    expect(answerOffline("What is Rohan's health score?", ctx(SNEHA), "off").mode).toBe("rules");
  });
  it("manager → own joiners only; buddy → never health, pulses or feedback, and only the joiners they buddy", () => {
    expect(answerOffline("What is Aarav's health score?", ctx(ANANYA), "off").answer).toBe("I can only answer about your own joiners — for Aarav, ask HR or their manager.");
    expect(answerOffline("What is Rohan's pulse like?", ctx("emp_pooja"), "off").answer).toBe("I can't share Rohan's health, pulses or feedback — for that, ask their manager or HR.");
    expect(answerOffline("Is Aarav behind on his tasks?", ctx("emp_pooja"), "off").answer).toBe("I can only answer about the joiners you buddy — for Aarav, ask their manager or HR.");
  });
  it("in scope is unchanged: a manager's own joiner, HR anyone, a joiner about themselves, and meeting questions keep their own line", () => {
    expect(answerOffline("What is Rohan's health score?", ctx(ANANYA), "off").answer).not.toMatch(/I can only answer/);
    expect(answerOffline("What is Aarav's health score?", ctx(MEERA), "off").answer).not.toMatch(/I can only answer/);
    expect(answerOffline("What's my progress?", ctx(SNEHA), "off").answer).toContain("35%");
    expect(answerOffline("When is Aarav's 30-day check-in?", ctx(SNEHA), "off").answer).toContain("I can only see your own meetings");
  });
});
