import { beforeEach, describe, expect, it } from "vitest";
import { adaptiveTrigger } from "@/lib/agentRules";
import { planRun } from "@/lib/agents/coordinator";
import { queueFor, runsFor } from "@/lib/agents/view";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { addDays } from "@/lib/dates";
import { runAgents } from "@/lib/server/agents";
import { addFeedback } from "@/lib/server/actions";
import { approveNudge } from "@/lib/server/approvals";
import { openMaterial, startQuiz, submitQuiz } from "@/lib/server/quiz";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";
import type { Nudge } from "@/lib/types";
import { DEMO_TODAY } from "@/data/constants";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "off", chat: () => Promise.reject(new Error("off")) };
let mem: ReturnType<typeof freshMemory>;
let store: Store;
const SNEHA_JOINED = addDays(DEMO_TODAY, -31);
const DAY8 = addDays(SNEHA_JOINED, 8);
const DAY31 = DEMO_TODAY;
const setToday = (d: string) => ((mem.app_clock[0] as { today: string }).today = d);
const run = () => runAgents({ trigger: "time_slider", actorId: "emp_meera" }, store, OFFLINE);
const sneha = (snap: Awaited<ReturnType<typeof loadSnapshot>>) => snap.employees.find((e) => e.id === "emp_sneha")!;
/** Sneha completes POSH the only way she can: open both documents, pass the knowledge check. */
async function snehaPassesPosh() {
  for (const docId of ["doc_posh", "doc_pii"]) await openMaterial({ actorId: "emp_sneha", docId, seconds: 300, reachedEnd: true }, store);
  const q = await startQuiz({ actorId: "emp_sneha", taskId: "emp_sneha__posh_pii" }, store, OFFLINE);
  const row = (mem.quiz_attempts as unknown as { id: string; questions: { answer: number }[] }[]).find((a) => a.id === q.attemptId)!;
  return submitQuiz({ actorId: "emp_sneha", attemptId: q.attemptId, answers: row.questions.map((x) => x.answer), acknowledged: true }, store);
}

beforeEach(() => {
  mem = freshMemory();
  store = memoryStore(mem);
});

describe("time travel: Day 8 vs Day 31 for Sneha", () => {
  it("the Day-30 survey doesn't exist at Day 8, and no plan change is proposed from it", async () => {
    setToday(DAY8);
    const snap = await loadSnapshot(store);
    expect(snap.feedback.some((f) => f.id === "fb_sneha_s30")).toBe(false);
    expect(snap.tasks.find((t) => t.id === "emp_sneha__survey30")!.status).toBe("not_started");
    expect(adaptiveTrigger(snap, sneha(snap)).reasons.join(" ")).not.toMatch(/survey/);
    expect(planRun(snap).planned.some((p) => p.kind === "plan_change" && p.employee_id === "emp_sneha")).toBe(false);

    setToday(DAY31);
    const later = await loadSnapshot(store);
    expect(later.feedback.some((f) => f.id === "fb_sneha_s30")).toBe(true);
    expect(adaptiveTrigger(later, sneha(later)).reasons.join(" ")).toMatch(/Day-30 survey 2\/5/);
  });

  it("proposals and runs made at Day 31 are hidden at Day 8, and a Day-8 run isn't blocked by them", async () => {
    setToday(DAY31);
    const r31 = await run();
    expect(r31.created).toBeGreaterThan(0);
    setToday(DAY8);
    let snap = await loadSnapshot(store);
    const meera = snap.employees.find((e) => e.id === "emp_meera")!;
    expect(queueFor(snap, meera)).toHaveLength(0);
    expect(runsFor(snap, meera).some((r) => r.run_id === r31.run_id)).toBe(false);

    const r8 = await run();
    snap = await loadSnapshot(store);
    const q = queueFor(snap, meera);
    expect(q.length).toBe(r8.created);
    expect(q.every((n) => n.created_on === DAY8)).toBe(true);
    expect(q.some((n) => n.kind === "plan_change" && n.employee_id === "emp_sneha")).toBe(false);
    // No two open proposals share a key in the raw table either.
    const open = (mem.nudges as unknown as Nudge[]).filter((n) => n.status === "proposed").map((n) => `${n.employee_id}|${n.task_id}|${n.reason}`);
    expect(new Set(open).size).toBe(open.length);
  });

  it("an approved plan change and a completion at Day 31 are undone in the view at Day 8, and come back at Day 31", async () => {
    setToday(DAY31);
    await run();
    const pc = (mem.nudges as unknown as Nudge[]).find((n) => n.kind === "plan_change" && n.employee_id === "emp_sneha")!;
    await approveNudge({ actorId: "emp_ananya", nudgeId: pc.id }, store);
    expect((await snehaPassesPosh()).passed).toBe(true);

    setToday(DAY8);
    let snap = await loadSnapshot(store);
    expect(snap.tasks.some((t) => t.id === "emp_sneha__adapt_buddy_checkin")).toBe(false);
    const fbo = snap.tasks.find((t) => t.id === "emp_sneha__functional_overview")!;
    expect(fbo.origin).toBe("template");
    expect(fbo.due_date).toBe(addDays(SNEHA_JOINED, 28));
    const posh8 = snap.tasks.find((t) => t.id === "emp_sneha__posh_pii")!;
    expect(posh8.status).toBe("not_started"); // completed, verified and opened later → none of it has happened yet
    expect([posh8.verified_by, posh8.opened_docs.length]).toEqual([null, 0]);
    expect(snap.quiz_attempts.filter((a) => a.employee_id === "emp_sneha")).toHaveLength(0); // (other joiners have seeded attempts)
    expect(snap.events.some((e) => e.action === "nudge.plan_change_approved")).toBe(false);

    setToday(DAY31);
    snap = await loadSnapshot(store);
    expect(snap.tasks.some((t) => t.id === "emp_sneha__adapt_buddy_checkin")).toBe(true);
    expect(snap.tasks.find((t) => t.id === "emp_sneha__posh_pii")!).toMatchObject({ status: "completed", verified_by: "quiz" });
    expect(snap.quiz_attempts.filter((a) => a.employee_id === "emp_sneha")).toHaveLength(1);
  });

  it("feedback written at a date is stamped with that simulated date", async () => {
    setToday(addDays(SNEHA_JOINED, 33));
    await addFeedback({ actorId: "emp_ananya", employeeId: "emp_sneha", kind: "manager_note", rating: 4, text: "Better week." }, store);
    let snap = await loadSnapshot(store);
    expect(snap.feedback.find((f) => f.text === "Better week.")!.created_at.slice(0, 10)).toBe(addDays(SNEHA_JOINED, 33));
    setToday(DAY31);
    snap = await loadSnapshot(store);
    expect(snap.feedback.some((f) => f.text === "Better week.")).toBe(false);
  });
});

describe("playbook (b): negative Day-30 feedback", () => {
  it("a 2/5 survey from Aarav at Day 31 → Risk reports it and the Journey agent proposes a plan change; the manager approves", async () => {
    const aaravJoined = addDays(DEMO_TODAY, -28);
    setToday(addDays(aaravJoined, 31)); // survey window opens on Day 31
    await run(); // baseline bands
    await addFeedback({ actorId: "emp_aarav", employeeId: "emp_aarav", kind: "day30_survey", rating: 2, text: "I don't know who to ask and my goals aren't clear." }, store);
    const r = await runAgents({ trigger: "survey", actorId: "emp_aarav", joinerIds: ["emp_aarav"], detail: "Day-30 survey" }, store, OFFLINE);
    const snap = await loadSnapshot(store);
    const pc = snap.nudges.find((n) => n.kind === "plan_change" && n.employee_id === "emp_aarav" && n.status === "proposed")!;
    expect(pc.summary).toMatch(/Day-30 survey 2\/5/);
    expect(pc.run_id).toBe(r.run_id);
    const riskLines = snap.agent_messages.filter((m) => m.run_id === r.run_id && m.from_agent === "risk").map((m) => String((m.content as { text?: string }).text));
    expect(riskLines.join(" ")).toMatch(/Aarav/);
    const res = await approveNudge({ actorId: "emp_rahul", nudgeId: pc.id }, store);
    expect(res.status).toBe("approved");
    expect((await loadSnapshot(store)).tasks.some((t) => t.id === "emp_aarav__adapt_buddy_checkin" && t.owner_id === "emp_karan")).toBe(true);
  });
});
