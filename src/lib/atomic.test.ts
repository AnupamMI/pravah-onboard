// Atomic writes + optimistic concurrency: a row write and its event are written together or not at all, and a write
// based on a stale read is refused with 409 (nothing written).
import { beforeEach, describe, expect, it } from "vitest";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import type { Feedback, Nudge, PlanChange, Task } from "@/lib/types";
import { addFeedback, setClock, TASK_CONFLICT, updateTaskStatus } from "@/lib/server/actions";
import { runAgents } from "@/lib/server/agents";
import { approveNudge, dismissNudge } from "@/lib/server/approvals";
import { freshMemory, memoryStore, StoreConflict, type EventRow, type Store, type Table } from "@/lib/server/store";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "off", chat: () => Promise.reject(new Error("off")) };
let mem: ReturnType<typeof freshMemory>;
let store: Store;
beforeEach(() => {
  mem = freshMemory();
  store = memoryStore(mem);
});

const tasks = () => mem.tasks as unknown as Task[];
const task = (id: string) => tasks().find((t) => t.id === id)!;
const eventCount = () => mem.events.length;
/** A Priya task she may move freely (no evidence rule), not started. */
const freeTask = () => tasks().find((t) => t.employee_id === "emp_priya" && t.owner_role === "joiner" && t.verify === "none" && t.status === "not_started")!;
/** A store that answers reads from an earlier copy of some tables: what a request sees if another one wrote in between. */
function staleReads(tables: Table[]): Store {
  const copy = new Map(tables.map((t) => [t, structuredClone(mem[t])]));
  return { ...store, all: async <T,>(t: Table) => (copy.has(t) ? (structuredClone(copy.get(t)) as T[]) : store.all<T>(t)) };
}
const ev = (over: Partial<EventRow> = {}): EventRow => ({ actor: "emp_priya", action: "test", entity: "task", entity_id: "x", before: null, after: null, source: null, on_date: "2026-12-23", ...over });

describe("task status: task + event together", () => {
  it("a status change writes the task and exactly one task event", async () => {
    const t = freeTask();
    const before = eventCount();
    await updateTaskStatus({ actorId: "emp_priya", taskId: t.id, status: "in_progress", expectedStatus: "not_started" }, store);
    expect(task(t.id).status).toBe("in_progress");
    const added = mem.events.slice(before) as unknown as EventRow[];
    expect(added.filter((e) => e.entity === "task" && e.entity_id === t.id)).toHaveLength(1);
  });

  it("an event that can't be written means the task isn't written either", async () => {
    const t = freeTask();
    const before = eventCount();
    await expect(store.updateTaskStatus(t.id, "not_started", { status: "completed" }, ev({ actor: "" }))).rejects.toThrow(/actor is required/);
    expect(task(t.id).status).toBe("not_started");
    expect(eventCount()).toBe(before);
  });

  it("a stale expected status writes neither (StoreConflict)", async () => {
    const t = freeTask();
    const before = eventCount();
    await expect(store.updateTaskStatus(t.id, "in_progress", { status: "completed" }, ev({ entity_id: t.id }))).rejects.toBeInstanceOf(StoreConflict);
    expect(task(t.id).status).toBe("not_started");
    expect(eventCount()).toBe(before);
  });
});

describe("task status: concurrent updates → 409", () => {
  it("someone else changed the task after this request read it → 409, nothing written", async () => {
    const t = freeTask();
    const stale = staleReads(["tasks"]);
    await updateTaskStatus({ actorId: "emp_priya", taskId: t.id, status: "in_progress" }, store); // the other person
    const before = eventCount();
    await expect(updateTaskStatus({ actorId: "emp_priya", taskId: t.id, status: "completed" }, stale)).rejects.toMatchObject({ status: 409, conflict: true, message: TASK_CONFLICT });
    expect(task(t.id).status).toBe("in_progress");
    expect(eventCount()).toBe(before);
  });

  it("the person saw an older status (expectedStatus) → 409, nothing written", async () => {
    const t = freeTask();
    await updateTaskStatus({ actorId: "emp_priya", taskId: t.id, status: "in_progress" }, store);
    const before = eventCount();
    await expect(updateTaskStatus({ actorId: "emp_priya", taskId: t.id, status: "in_progress", expectedStatus: "not_started" }, store)).rejects.toMatchObject({ status: 409, message: TASK_CONFLICT });
    expect(eventCount()).toBe(before);
  });

  it("two simultaneous updates: one wins, the other gets 409; one event", async () => {
    const t = freeTask();
    const before = eventCount();
    const results = await Promise.allSettled([
      updateTaskStatus({ actorId: "emp_priya", taskId: t.id, status: "in_progress", expectedStatus: "not_started" }, store),
      updateTaskStatus({ actorId: "emp_priya", taskId: t.id, status: "completed", expectedStatus: "not_started" }, store),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ status: 409 });
    expect((mem.events.slice(before) as unknown as EventRow[]).filter((e) => e.entity_id === t.id)).toHaveLength(1);
  });
});

describe("feedback: row + event together", () => {
  const week1 = () => addFeedback({ actorId: "emp_priya", employeeId: "emp_priya", kind: "week1_checkin", rating: null, text: "", answers: { setup: "yes", who_to_ask: "partly", clarity: "no" } }, store);
  const priyaWeek1 = () => (mem.feedback as unknown as Feedback[]).filter((f) => f.employee_id === "emp_priya" && f.kind === "week1_checkin");

  it("a note writes one feedback row and one event", async () => {
    const before = eventCount();
    const row = await addFeedback({ actorId: "emp_neha", employeeId: "emp_priya", kind: "manager_note", rating: 4, text: "Good first month." }, store);
    expect(mem.feedback.some((f) => f.id === row.id)).toBe(true);
    expect((mem.events.slice(before) as unknown as EventRow[]).map((e) => e.action)).toEqual(["feedback.added"]);
  });

  it("an event that can't be written means no feedback row", async () => {
    const rows = mem.feedback.length;
    const before = eventCount();
    await expect(store.addFeedback({ feedback: { id: "fb_x", employee_id: "emp_priya", author_id: "emp_neha", kind: "manager_note", rating: 3, text: "x", answers: null, created_at: "2026-12-23T10:00:00Z" }, event: ev({ action: "" }) })).rejects.toThrow();
    expect(mem.feedback.length).toBe(rows);
    expect(eventCount()).toBe(before);
  });

  it("a survey task that changed meanwhile → no feedback row, no events", async () => {
    const t = freeTask();
    const rows = mem.feedback.length;
    const before = eventCount();
    await expect(
      store.addFeedback({
        feedback: { id: "fb_y", employee_id: "emp_priya", author_id: "emp_priya", kind: "day30_survey", rating: 4, text: "", answers: null, created_at: "2026-12-23T10:00:00Z" },
        event: ev({ action: "feedback.added", entity: "feedback", entity_id: "fb_y" }),
        task: { id: t.id, expected: "in_progress", patch: { status: "completed" }, event: ev({ entity_id: t.id }) },
      }),
    ).rejects.toBeInstanceOf(StoreConflict);
    expect(mem.feedback.length).toBe(rows);
    expect(task(t.id).status).toBe("not_started");
    expect(eventCount()).toBe(before);
  });

  it("a once-only check-in sent twice at the same time is stored once; the other gets 409", async () => {
    mem.feedback = mem.feedback.filter((f) => !(f.employee_id === "emp_priya" && f.kind === "week1_checkin"));
    await setClock({ actorId: "emp_meera", today: "2026-12-13" }, store); // Priya's Day 7: the window is open
    const results = await Promise.allSettled([week1(), week1()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ status: 409, message: "Already answered — thank you" });
    expect(priyaWeek1()).toHaveLength(1);
  });
});

describe("approval decisions: nudge + task changes + events together", () => {
  const proposals = () => mem.nudges as unknown as Nudge[];
  async function proposal(kind: Nudge["kind"]) {
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    return proposals().find((n) => n.kind === kind && n.status === "proposed" && n.employee_id === "emp_sneha") ?? proposals().find((n) => n.kind === kind && n.status === "proposed")!;
  }
  const deciderFor = (n: Nudge) => (n.employee_id === "emp_aarav" ? "emp_rahul" : n.employee_id === "emp_priya" ? "emp_neha" : "emp_ananya");

  it("approve and dismiss at the same time: one wins, the other gets 409; one decision event", async () => {
    const n = await proposal("reminder");
    const before = eventCount();
    const results = await Promise.allSettled([approveNudge({ actorId: deciderFor(n), nudgeId: n.id }, store), dismissNudge({ actorId: deciderFor(n), nudgeId: n.id }, store)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ status: 409, conflict: true });
    expect((mem.events.slice(before) as unknown as EventRow[]).filter((e) => e.entity === "nudge" && e.entity_id === n.id)).toHaveLength(1);
  });

  it("a plan change whose task changed since it was read → nothing written (nudge, tasks, events)", async () => {
    const n = await proposal("plan_change");
    const changes = n.proposed_changes as PlanChange[];
    const stale = staleReads(["tasks", "nudges"]);
    const move = changes.find((c) => c.op === "reschedule");
    if (move && move.op === "reschedule") task(move.task_id).status = task(move.task_id).status === "in_progress" ? "not_started" : "in_progress"; // someone else
    else {
      const add = changes.find((c) => c.op === "add")!;
      if (add.op === "add") mem.tasks.push({ ...structuredClone(task(tasks()[0].id)), id: add.task.id }); // a planned task appeared meanwhile
    }
    const snapshot = JSON.stringify({ tasks: mem.tasks, nudges: mem.nudges });
    const before = eventCount();
    await expect(approveNudge({ actorId: deciderFor(n), nudgeId: n.id }, stale)).rejects.toMatchObject({ status: 409, conflict: true });
    expect(JSON.stringify({ tasks: mem.tasks, nudges: mem.nudges })).toBe(snapshot);
    expect(eventCount()).toBe(before);
  });

  it("an approved plan change writes the nudge, its tasks and one event per change, plus the decision", async () => {
    const n = await proposal("plan_change");
    const before = eventCount();
    const res = await approveNudge({ actorId: deciderFor(n), nudgeId: n.id }, store);
    expect(proposals().find((x) => x.id === n.id)!.status).toBe("approved");
    const added = mem.events.slice(before) as unknown as EventRow[];
    const changed = (res.applied?.added.length ?? 0) + (res.applied?.moved.length ?? 0);
    expect(added.filter((e) => e.action.endsWith("_by_plan_change"))).toHaveLength(changed);
    expect(added.filter((e) => e.action === "nudge.plan_change_approved")).toHaveLength(1);
    for (const id of res.applied?.added ?? []) expect(task(id).origin).toBe("agent_plan_change");
  });
});
