// Exit flow: dropout closes tasks and leaves stats alone; leaving → exit plan; withdrawal restores the plan exactly;
// a leaver never blocks their pod; stats exclude leavers; the anonymity threshold; no person id in exit surveys or
// AI logs; exit follow-ups are proposals (simulated) and the Analyst suggests process fixes; brief numbers unchanged.
import { beforeEach, describe, expect, it } from "vitest";
import type { AiCallRow } from "@/lib/aiAudit";
import type { ChatResult, LlmProvider } from "@/lib/assistant/llm-types";
import { addDays } from "@/lib/dates";
import { earlyExits, EXIT, exitPlanTasks, exitsAsOf, exitState, headcount, headcountText, learningThemes, NOT_ENOUGH, type ExitSurveyRow } from "@/lib/exits";
import { podMilestones, podsOf } from "@/lib/pods";
import { expectedProgress, overdueTasks, progress } from "@/lib/rules";
import type { Employee, ExitRecord, Nudge, PodMember, Task } from "@/lib/types";
import { joinersOf } from "@/lib/views";
import { ActionError, setClock, updateTaskStatus } from "@/lib/server/actions";
import { runAgents } from "@/lib/server/agents";
import { approveNudge } from "@/lib/server/approvals";
import { flushAiAudit, withAudit } from "@/lib/server/audit";
import { raiseExit, submitExitSurvey, withdrawExit } from "@/lib/server/exits";
import { addJoiner } from "@/lib/server/joiners";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";

let mem: ReturnType<typeof freshMemory>;
let store: Store;
beforeEach(() => {
  mem = freshMemory();
  store = memoryStore(mem);
});
const tasks = () => mem.tasks as unknown as Task[];
const mineOf = (id: string) => tasks().filter((t) => t.employee_id === id);
const today = () => String((mem.app_clock[0] as { today: string }).today);
const offline: LlmProvider = { name: "none", model: null, available: false, reason: "test", chat: async () => { throw new Error("offline"); } } as unknown as LlmProvider;
const fake = (content: string): LlmProvider => ({ name: "groq", model: "openai/gpt-oss-120b", available: true, chat: async (): Promise<ChatResult> => ({ content, tool_calls: [], usage: { in: 10, out: 20 } }) });

async function prejoiner(name = "Tara Iyer") {
  const r = await addJoiner({ actorId: "emp_meera", name, department: "Product", designation: "Associate Product Manager", managerId: "emp_kavya", buddyId: "emp_arjun", joiningDate: addDays(today(), 5) }, store);
  return r.joiner;
}
async function started(name = "Tanvi Joshi", days = 20) {
  const r = await addJoiner({ actorId: "emp_meera", name, department: "Product", designation: "Associate Product Manager", managerId: "emp_kavya", buddyId: "emp_arjun", joiningDate: today(), startedDaysAgo: days }, store);
  return r.joiner;
}
const strip = (t: Task) => Object.fromEntries(Object.entries(t).filter(([, v]) => v !== null && v !== undefined));
const BRIEF: Record<string, number> = { emp_aarav: 75, emp_priya: 45, emp_rohan: 90, emp_sneha: 35, emp_kabir: 60 };

describe("A. pre-joining dropout", () => {
  it("closes pre-joining tasks as “Not needed — not joining”, never overdue, never in progress or stats", async () => {
    const j = await prejoiner();
    const before = mineOf(j.id);
    expect(before.length).toBeGreaterThan(5);
    const r = await raiseExit({ actorId: "emp_meera", employeeId: j.id, kind: "not_joining", reason: "offer_elsewhere", note: "Took another offer" }, store);
    expect(r.closed).toBe(before.length);
    const after = mineOf(j.id);
    expect(after.every((t) => t.status === "not_needed" && t.closed_reason === "not_joining" && t.exit_prev)).toBe(true);
    expect(progress(after)).toBe(0);
    expect(overdueTasks(after, addDays(today(), 400))).toEqual([]);
    expect(expectedProgress(after, today())).toBe(0);
    const snap = await loadSnapshot(store);
    expect(snap.exits.map((x) => x.employee_id)).toEqual([j.id]);
    expect(JSON.stringify(snap.exits)).not.toContain("Took another offer"); // the note stays on the server
    expect(exitState(snap.exits[0], snap.today)).toBe("not_joining");
  });
  it("only for someone who hasn't joined, only HR or their manager, and a second raise is a 409", async () => {
    const j = await prejoiner();
    await expect(raiseExit({ actorId: "emp_meera", employeeId: j.id, kind: "leaving", reason: "personal", lastDay: addDays(today(), 10) }, store)).rejects.toThrow(/hasn't joined yet/);
    await expect(raiseExit({ actorId: "emp_rahul", employeeId: j.id, kind: "not_joining", reason: "personal" }, store)).rejects.toMatchObject({ status: 403 });
    await expect(raiseExit({ actorId: "emp_sneha", employeeId: j.id, kind: "not_joining", reason: "personal" }, store)).rejects.toMatchObject({ status: 403 });
    await raiseExit({ actorId: "emp_kavya", employeeId: j.id, kind: "not_joining", reason: "relocation" }, store);
    const again = raiseExit({ actorId: "emp_meera", employeeId: j.id, kind: "not_joining", reason: "other" }, store);
    await expect(again).rejects.toBeInstanceOf(ActionError);
    await expect(again).rejects.toMatchObject({ status: 409, conflict: true });
  });
  it("Follow-up proposes cancel IT requests, tell buddy + manager (simulated) and release the pod seat; approving the seat releases it", async () => {
    const j = await prejoiner();
    expect((mem.pod_members as unknown as PodMember[]).some((m) => m.employee_id === j.id)).toBe(true);
    await raiseExit({ actorId: "emp_meera", employeeId: j.id, kind: "not_joining", reason: "offer_elsewhere" }, store);
    await runAgents({ trigger: "exit", actorId: "emp_meera", joinerIds: [j.id] }, store, offline);
    const open = (mem.nudges as unknown as Nudge[]).filter((n) => n.employee_id === j.id && n.status === "proposed");
    expect(open.map((n) => n.reason).sort()).toEqual(["exit:cancel_it", "exit:notify_buddy", "exit:notify_manager", "exit:pod_seat"]);
    expect(open.filter((n) => n.kind === "reminder").every((n) => /Demo: nothing is really sent/.test(n.draft_text))).toBe(true);
    // No reminder or plan change for an exited joiner; nothing applied without a person.
    expect(open.some((n) => n.reason.startsWith("overdue:") || n.reason.startsWith("prejoin:"))).toBe(false);
    expect((mem.pod_members as unknown as PodMember[]).some((m) => m.employee_id === j.id)).toBe(true);
    const seat = open.find((n) => n.reason === "exit:pod_seat")!;
    const res = await approveNudge({ actorId: "emp_meera", nudgeId: seat.id }, store);
    expect(res.status).toBe("approved");
    expect((mem.pod_members as unknown as PodMember[]).some((m) => m.employee_id === j.id)).toBe(false);
    const sent = await approveNudge({ actorId: "emp_meera", nudgeId: open.find((n) => n.reason === "exit:cancel_it")!.id }, store);
    expect(sent.status).toBe("sent"); // SIMULATED
  });
});

describe("B. leaving during Days 1–90", () => {
  it("switches to an exit plan: open tasks → “Not needed — leaving”, history kept, six exit tasks dated from the last day", async () => {
    const j = await started();
    const lastDay = addDays(today(), 14);
    const done = mineOf(j.id).filter((t) => t.status === "completed").length;
    expect(done).toBeGreaterThan(0);
    await raiseExit({ actorId: "emp_kavya", employeeId: j.id, kind: "leaving", reason: "compensation", lastDay }, store);
    const mine = mineOf(j.id);
    expect(mine.filter((t) => t.status === "completed").length).toBe(done); // history untouched
    expect(mine.filter((t) => t.origin !== "exit" && t.status !== "completed").every((t) => t.status === "not_needed" && t.closed_reason === "leaving")).toBe(true);
    const exitTasks = mine.filter((t) => t.origin === "exit");
    expect(exitTasks.map((t) => [t.title, t.owner_role, t.due_date])).toEqual(
      expect.arrayContaining([
        ["Write a handover note", "manager", addDays(lastDay, -2)],
        ["Return laptop & ID card", "joiner", lastDay],
        ["Revoke system access (SIMULATED)", "it", lastDay],
        ["Final settlement — Finance (SIMULATED)", "hr", addDays(lastDay, 14)],
        ["Relieving & experience letter", "hr", addDays(lastDay, 3)], // the relieving letter comes after the last day
        ["Optional: anonymous exit survey", "joiner", lastDay],
      ]),
    );
    expect(exitTasks).toHaveLength(6);
    // Excluded from progress and overdue: only exit tasks are open, and they aren't onboarding work.
    expect(overdueTasks(mine, addDays(lastDay, 30))).toEqual([]);
    // Closed work is read-only.
    const closed = mine.find((t) => t.status === "not_needed")!;
    await expect(updateTaskStatus({ actorId: "emp_meera", taskId: closed.id, status: "completed" }, store)).rejects.toMatchObject({ status: 409 });
    // Exit tasks can be worked on.
    await updateTaskStatus({ actorId: j.id, taskId: `${j.id}__exit_laptop`, status: "completed" }, store);
  });
  it("“Resignation withdrawn” restores the original plan and task states exactly (round trip)", async () => {
    const j = await started();
    await updateTaskStatus({ actorId: "emp_meera", taskId: mineOf(j.id).find((t) => t.status === "not_started")!.id, status: "in_progress" }, store);
    const before = mineOf(j.id).map(strip).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    await raiseExit({ actorId: "emp_meera", employeeId: j.id, kind: "leaving", reason: "personal", lastDay: addDays(today(), 10) }, store);
    expect(mineOf(j.id).length).toBe(before.length + 6);
    await withdrawExit({ actorId: "emp_kavya", employeeId: j.id }, store);
    const after = mineOf(j.id).map(strip).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    expect(after).toEqual(before);
    const snap = await loadSnapshot(store);
    expect(snap.exits).toEqual([]);
    await expect(withdrawExit({ actorId: "emp_meera", employeeId: j.id }, store)).rejects.toMatchObject({ status: 409 });
  });
  it("after the last working day: “Left”, read-only, and the clock moved back brings “Leaving” back", async () => {
    const j = await started();
    const lastDay = addDays(today(), 3);
    const raisedOn = today();
    await raiseExit({ actorId: "emp_meera", employeeId: j.id, kind: "leaving", reason: "personal", lastDay }, store);
    await setClock({ actorId: "emp_meera", today: addDays(lastDay, 1) }, store);
    let snap = await loadSnapshot(store);
    expect(exitState(snap.exits[0], snap.today)).toBe("left");
    await expect(updateTaskStatus({ actorId: j.id, taskId: `${j.id}__exit_laptop`, status: "completed" }, store)).rejects.toThrow(/read-only/);
    await expect(withdrawExit({ actorId: "emp_meera", employeeId: j.id }, store)).rejects.toThrow(/already left/);
    await setClock({ actorId: "emp_meera", today: addDays(raisedOn, -1) }, store);
    snap = await loadSnapshot(store);
    expect(snap.exits).toEqual([]); // not raised yet on that day
    expect(snap.tasks.filter((t) => t.employee_id === j.id).some((t) => t.status === "not_needed" || t.origin === "exit")).toBe(false);
  });
  it("a pod isn't blocked by a leaver: the remaining members still reach their milestone", () => {
    const emp = (id: string): Employee => ({ id, name: id, department: "X", designation: "Y", manager_id: null, buddy_id: null, joining_date: "2026-12-01", role: "joiner", email: "x@acevector.example" });
    const t = (e: string, status: Task["status"]): Task => ({ id: `${e}__t`, employee_id: e, activity_id: null, title: "T", phase: "onboarding", owner_role: "joiner", owner_id: e, mandatory: false, tags: [], start_date: "2026-12-01", due_date: "2026-12-10", status, completed_at: status === "completed" ? "2026-12-09T10:00:00Z" : null, updated_by: null, origin: "template", verify: "none", verified_by: null, verified_at: null, opened_docs: [], opened_at: null, time_spent_s: 0 });
    const employees = [emp("a"), emp("b"), emp("c")];
    const pods = podsOf(["a", "b", "c"].map((id) => ({ id, employee_id: id, pod_id: "p1" })), employees);
    const list = [t("a", "completed"), t("b", "completed"), t("c", "not_needed")];
    expect(podMilestones(pods, list).filter((m) => m.phase === "onboarding")).toEqual([]); // blocked if the leaver counted
    const m = podMilestones(pods, list, new Set(["c"])).filter((x) => x.phase === "onboarding");
    expect(m).toHaveLength(1);
    expect(m[0].member_ids).toEqual(["a", "b"]);
  });
});

describe("D. HR numbers", () => {
  it("leavers are excluded from averages; counts read “4 active · 1 left”", async () => {
    const j = await started();
    await raiseExit({ actorId: "emp_meera", employeeId: j.id, kind: "leaving", reason: "personal", lastDay: addDays(today(), 2) }, store);
    await setClock({ actorId: "emp_meera", today: addDays(today(), 3) }, store);
    const snap = await loadSnapshot(store);
    const everyone = joinersOf(snap);
    const active = everyone.filter((s) => !s.exit);
    expect(active.map((s) => s.joiner.id).sort()).toEqual(Object.keys(BRIEF).sort());
    const h = headcount(everyone.map((s) => s.joiner.id), snap.exits, snap.today);
    expect(headcountText(h)).toBe("5 active · 1 left");
    const product = everyone.filter((s) => s.joiner.department === "Product").map((s) => s.joiner.id);
    expect(headcountText(headcount(product, snap.exits, snap.today))).toMatch(/active · 1 left$/);
  });
  it("department-level (and overall) reasons only with ≥ 3 exits, else “Not enough to show”", () => {
    const x = (id: string, department: string, reason: ExitRecord["reason"]): ExitRecord => ({ id, employee_id: id, kind: "leaving", reason, last_day: "2027-01-10", raised_by: "emp_meera", raised_on: "2026-12-20", status: "active", department });
    const two = earlyExits([x("a", "Tech", "personal"), x("b", "Tech", "compensation")]);
    expect(two.byDepartment[0].reasons).toBeNull();
    expect(two.reasons).toBeNull();
    expect(EXIT.MIN_GROUP).toBe(3);
    expect(NOT_ENOUGH).toBe("Not enough to show");
    const three = earlyExits([x("a", "Tech", "personal"), x("b", "Tech", "compensation"), x("c", "Tech", "personal"), { ...x("d", "Sales", "other"), kind: "not_joining", last_day: null }]);
    expect(three.byDepartment.find((d) => d.department === "Tech")!.reasons).toEqual([
      { reason: "personal", label: "Personal", count: 2 },
      { reason: "compensation", label: "Compensation", count: 1 },
    ]);
    expect(three.byDepartment.find((d) => d.department === "Sales")!.reasons).toBeNull();
    expect([three.total, three.preJoining, three.during]).toEqual([4, 1, 3]);
  });
});

describe("C + E. anonymous exit survey and the Analyst's learning loop", () => {
  it("stores no person id; the Analyst suggests a process fix to HR; AI logs carry no person id", async () => {
    const j = await started();
    await raiseExit({ actorId: "emp_meera", employeeId: j.id, kind: "leaving", reason: "personal", lastDay: addDays(today(), 10) }, store);
    await expect(submitExitSurvey({ actorId: "emp_sneha", answers: {} }, store)).rejects.toMatchObject({ status: 403 });
    await submitExitSurvey({ actorId: j.id, answers: { expectations: 2, manager: 4, clarity: 1, belonging: 3, helped: "clearer_plan", text: "Nobody told me who to ask. Mail me at tanvi@example.com" } }, store);
    const rows = mem.exit_surveys as unknown as ExitSurveyRow[];
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]).sort()).toEqual(["answers", "created_on", "id", "signals", "text"]);
    expect(JSON.stringify(rows[0])).not.toMatch(/emp_|Tanvi Joshi|Product/);
    expect(mineOf(j.id).find((t) => t.id.endsWith("__exit_survey"))!.status).toBe("completed");
    await expect(submitExitSurvey({ actorId: j.id, answers: { expectations: 2, manager: 4, clarity: 1, belonging: 3, helped: "team" } }, store)).rejects.toMatchObject({ status: 409 });
    // The survey never reaches the snapshot.
    expect(JSON.stringify(await loadSnapshot(store))).not.toContain("Nobody told me");

    const llm = withAudit(fake(JSON.stringify({ drafts: [] })), { feature: "agent_draft" });
    await runAgents({ trigger: "exit_survey", actorId: "system" }, store, llm);
    await flushAiAudit();
    const learning = (mem.nudges as unknown as Nudge[]).filter((n) => n.kind === "learning");
    expect(learning.length).toBeGreaterThan(0);
    expect(learning.every((n) => n.employee_id === "emp_meera" && n.recipient_role === "hr" && n.agent === "insight")).toBe(true);
    const clarity = learning.find((n) => n.reason === "exit_learning:onboarding_clarity")!;
    expect(clarity.summary).toMatch(/^What we can fix for future joiners/);
    expect(clarity.draft_text).toMatch(/no one is named, nothing is predicted/);
    for (const n of learning) expect(`${n.summary} ${n.draft_text} ${JSON.stringify(n.signals)}`).not.toMatch(/Tanvi|emp_|risk score of|will leave/i);
    // Approving adds it to HR's list; nothing is sent.
    expect((await approveNudge({ actorId: "emp_meera", nudgeId: clarity.id }, store)).status).toBe("approved");
    // AI logs: nothing identifies the leaver.
    const calls = JSON.stringify(mem.ai_calls as unknown as AiCallRow[]);
    expect(calls).not.toMatch(/emp_|Tanvi|tanvi@example\.com/);
    // Shows up in the Control Room as part of Analyst's last run.
    const line = (mem.agent_messages as unknown as { from_agent: string; content: { type: string; text: string } }[]).filter((m) => m.from_agent === "insight").at(-1)!;
    expect(line.content.text).toMatch(/Exit surveys: 1 anonymous — \d+ new suggestions? for future joiners/);
  });
  it("themes come from rules (structured answers + text), compared with the leaver's signals", () => {
    const row = (a: Record<string, unknown>, s: Partial<ExitSurveyRow["signals"]> = {}, text = ""): ExitSurveyRow => ({ id: "x", created_on: "2026-12-20", answers: a as ExitSurveyRow["answers"], text, signals: { kind: "leaving", missed_checkins: 0, expectation_gap: false, low_pulse_weeks: 0, overdue_at_exit: 0, ...s } });
    const t = learningThemes([row({ expectations: 1, manager: 5, clarity: 5, belonging: 5, helped: "not_onboarding" }, { expectation_gap: true }), row({ expectations: 2, manager: 5, clarity: 5, belonging: 5, helped: "clearer_role" })]);
    expect(t[0]).toMatchObject({ id: "expectation_gap", surveys: 2, matched: 1 });
    expect(learningThemes([row({ expectations: 5, manager: 5, clarity: 5, belonging: 5, helped: "not_onboarding" })])).toEqual([]);
  });
});

describe("brief joiners are never exited and keep their numbers", () => {
  it("seed has no exits and progress stays 75/45/90/35/60", async () => {
    const snap = await loadSnapshot(store);
    expect(snap.exits).toEqual([]);
    for (const [id, pct] of Object.entries(BRIEF)) expect(progress(snap.tasks.filter((t) => t.employee_id === id))).toBe(pct);
    expect(exitsAsOf([], snap.today)).toEqual([]);
  });
  it("exit plan never dates a task before today", () => {
    const j = { id: "x", name: "X Y", manager_id: "m", buddy_id: null } as Employee;
    const list = exitPlanTasks(j, "2026-12-24", "2026-12-23", "emp_meera");
    expect(list.every((t) => t.start_date >= "2026-12-23" && t.due_date >= t.start_date)).toBe(true);
  });
});
