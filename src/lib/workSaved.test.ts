import { describe, expect, it } from "vitest";
import { runAgents } from "@/lib/server/agents";
import { workSaved } from "@/lib/server/workSaved";
import { freshMemory, memoryStore } from "@/lib/server/store";
import { hoursOf, isPersonActor, MINUTES_PER_TASK, summariseWork, WORK_ORDER, workAssumptions, type WorkInput } from "@/lib/workSaved";

const TODAY = "2026-12-23";
const REAL = "2026-12-31";
const ev = (action: string, on_date: string, extra: Partial<WorkInput["events"][number]> = {}): WorkInput["events"][number] => ({ actor: "system", action, entity: "nudge", entity_id: "x", on_date, at: `${on_date}T10:00:00Z`, after: null, ...extra });
const nudge = (kind: string, created_on: string) => ({ kind, created_on, created_at: `${REAL}T00:00:00Z` });

/** One of everything inside the window, plus decoys just outside it. */
function fixed(): WorkInput {
  return {
    today: TODAY,
    realToday: REAL,
    viewerId: "emp_meera",
    nudges: [nudge("reminder", "2026-12-17"), nudge("reminder", TODAY), nudge("reminder", "2026-12-16"), nudge("reminder", "2026-12-24"), nudge("plan_change", "2026-12-20"), nudge("reschedule", TODAY), nudge("escalation", TODAY)],
    events: [
      ev("agents.run", TODAY, { entity: "agent_run", entity_id: "run_a" }),
      ev("agents.run", "2026-12-10", { entity: "agent_run", entity_id: "run_old" }),
      ev("nudge.auto_approved", "2026-12-22", { actor: "agent:autopilot" }),
      ev("nudge.sent_simulated", "2026-12-22", { actor: "agent:autopilot" }),
      ev("nudge.sent_simulated", "2026-12-21", { actor: "emp_meera" }),
      ev("nudge.plan_change_approved", "2026-12-21", { actor: "emp_meera" }),
      ev("nudge.sent_simulated", "2026-12-22", { actor: "emp_ananya" }),
      ev("nudge.dismissed", "2026-12-22", { actor: "emp_meera" }),
      ev("nudge.sent_simulated", "2026-12-15", { actor: "emp_meera" }),
    ],
    quizAttempts: [{ on_date: "2026-12-18", submitted_at: "2026-12-18T09:00:00Z" }, { on_date: "2026-12-19", submitted_at: null }, { on_date: "2026-12-07", submitted_at: "2026-12-07T09:00:00Z" }],
    anonQuestions: [{ status: "ai_answered", created_at: "2026-12-20" }, { status: "ai_answered", created_at: "2026-12-16" }, { status: "pending", created_at: "2026-12-22" }],
    aiCalls: [
      { feature: "assistant", outcome: "ok", at: "2026-12-30T08:00:00Z", actor_role: "joiner", input_preview: "sick days?", output_preview: "Up to 12 a year" },
      { feature: "assistant", outcome: "ok", at: "2026-12-25T08:00:00Z", actor_role: "manager", input_preview: "KRA due?", output_preview: "By Day 30" },
      { feature: "assistant", outcome: "ok", at: "2026-12-24T08:00:00Z", actor_role: "joiner", input_preview: "old", output_preview: "x" },
      { feature: "assistant", outcome: "fallback", at: "2026-12-30T08:00:00Z", actor_role: "joiner", input_preview: "q", output_preview: "x" },
      { feature: "attention", outcome: "ok", at: "2026-12-30T08:00:00Z", actor_role: "manager", input_preview: "q", output_preview: "x" },
    ],
    scenarios: [{ created_at: "2026-12-29T00:00:00Z" }, { created_at: "2026-12-01T00:00:00Z" }],
    runBands: { run_a: { emp_sneha: { band: "needs_support" }, emp_priya: { band: "watch" }, emp_rohan: { band: "on_track" } }, run_old: { emp_kabir: { band: "needs_support" } } },
  };
}

describe("AI did this for you — counts", () => {
  it("counts each kind of work from a fixed event set, inside the 7-day window only", () => {
    const w = summariseWork(fixed());
    expect(w.from).toBe("2026-12-17");
    expect(w.to).toBe(TODAY);
    expect(w.counts).toEqual({ reminder: 2, plan_change: 1, knowledge_check: 1, scenario: 1, question: 3, reschedule: 1, risk_flag: 2, auto_approved: 1, welcome_email: 0, manager_brief: 0, success_measures: 0, kra: 0, mentor_suggestion: 0, learning_plan: 0, readiness: 0 });
  });

  it("the viewer's approvals and other people's; Autopilot, the system and dismissals don't count as approvals", () => {
    const w = summariseWork(fixed());
    expect(w.approvedByYou).toBe(2);
    expect(w.approvedByOthers).toBe(1);
    expect(isPersonActor("agent:autopilot")).toBe(false);
    expect(isPersonActor("system")).toBe(false);
    expect(isPersonActor("emp_meera")).toBe(true);
  });

  it("nothing in the window → zeros and 0 h", () => {
    const w = summariseWork({ ...fixed(), today: "2026-11-01", realToday: "2026-11-01" });
    expect(Object.values(w.counts).every((n) => n === 0)).toBe(true);
    expect(w.minutes).toBe(0);
    expect(w.hours).toBe(0);
  });
});

describe("AI did this for you — Ask Pravah answers", () => {
  it("one per question per day: tool steps, repeats, setup (system) calls and empty replies don't add", () => {
    const call = (at: string, q: string, extra: Partial<WorkInput["aiCalls"][number]> = {}) => ({ feature: "assistant", outcome: "ok", at, actor_role: "joiner", input_preview: q, output_preview: "answer", ...extra });
    const w = summariseWork({
      ...fixed(),
      anonQuestions: [],
      aiCalls: [
        call("2026-12-30T08:00:00Z", "sick days?", { output_preview: null }), // tool step
        call("2026-12-30T08:00:02Z", "sick days?"),
        call("2026-12-30T09:00:00Z", "sick days?"), // asked again the same day
        call("2026-12-29T09:00:00Z", "sick days?"), // another day
        call("2026-12-30T10:00:00Z", "wfh?", { cache_hit: true } as never),
        call("2026-12-28T10:00:00Z", "chip warm-up", { actor_role: "system" }),
      ],
    });
    expect(w.counts.question).toBe(3);
  });
});

describe("AI did this for you — hours", () => {
  it("minutes = Σ count × fixed minutes; hours to one decimal", () => {
    const w = summariseWork(fixed());
    const expected = 2 * 5 + 1 * 15 + 1 * 20 + 1 * 15 + 3 * 5 + 1 * 10 + 2 * 10 + 1 * MINUTES_PER_TASK.auto_approved;
    expect(w.minutes).toBe(expected);
    expect(w.hours).toBe(hoursOf(expected));
    expect(hoursOf(120)).toBe(2);
    expect(hoursOf(125)).toBe(2.1);
    expect(hoursOf(0)).toBe(0);
  });

  it("the documented minutes per task, and one tooltip line for each", () => {
    expect(MINUTES_PER_TASK).toMatchObject({ reminder: 5, plan_change: 15, knowledge_check: 20, scenario: 15, question: 5, reschedule: 10, risk_flag: 10 });
    expect(workAssumptions()).toHaveLength(WORK_ORDER.length);
    expect(workAssumptions()[0]).toBe("writing a reminder to the right person: 5 min");
  });

  it("on the seed after the reset's agent run: sensible, not zero and not absurd; HR only", { timeout: 60_000 }, async () => {
    const store = memoryStore(freshMemory());
    await runAgents({ trigger: "demo_reset", actorId: "system" }, store);
    const w = await workSaved({ actorId: "emp_meera" }, store, new Date("2026-12-31T06:00:00Z"));
    expect(w.counts).toEqual({ reminder: 11, plan_change: 1, knowledge_check: 1, scenario: 0, question: 0, reschedule: 1, risk_flag: 2, auto_approved: 0, welcome_email: 0, manager_brief: 0, success_measures: 0, kra: 0, mentor_suggestion: 3, learning_plan: 0, readiness: 2 });
    expect(w.hours).toBe(3.4); // + 3 mentor suggestions (15 min) and 2 readiness assessments (20 min)
    expect(w.approvedByYou + w.approvedByOthers).toBe(0);
    await expect(workSaved({ actorId: "emp_ananya" }, store)).rejects.toThrow(/for HR/);
  });
});
