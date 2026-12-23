import { beforeEach, describe, expect, it } from "vitest";
import { canAddFeedback, canUpdateTask, visibleJoiners } from "@/lib/permissions";
import { progress, surveyOpen } from "@/lib/rules";
import type { Employee, Task } from "@/lib/types";
import { addFeedback, setClock, updateTaskStatus } from "./actions";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "./store";

let store: Store;
let mem: ReturnType<typeof freshMemory>;
beforeEach(() => {
  mem = freshMemory();
  store = memoryStore(mem);
});

const people = () => mem.employees as unknown as Employee[];
const person = (id: string) => people().find((e) => e.id === id)!;
const taskById = (id: string) => (mem.tasks as unknown as Task[]).find((t) => t.id === id)!;

describe("permissions", () => {
  it("a joiner may update their own joiner-owned task", () => {
    expect(canUpdateTask(person("emp_sneha"), taskById("emp_sneha__posh_pii"), person("emp_sneha"))).toBe(true);
  });
  it("a joiner may not update a manager-owned task without an evidence step", () => {
    expect(canUpdateTask(person("emp_sneha"), taskById("emp_sneha__functional_overview"), person("emp_sneha"))).toBe(false);
  });
  it("a joiner may not update another joiner's task", () => {
    expect(canUpdateTask(person("emp_aarav"), taskById("emp_sneha__posh_pii"), person("emp_sneha"))).toBe(false);
  });
  it("a manager may update their joiner's tasks but not other teams'", () => {
    expect(canUpdateTask(person("emp_ananya"), taskById("emp_sneha__posh_pii"), person("emp_sneha"))).toBe(true);
    expect(canUpdateTask(person("emp_rahul"), taskById("emp_sneha__posh_pii"), person("emp_sneha"))).toBe(false);
  });
  it("a buddy may update only tasks they own", () => {
    expect(canUpdateTask(person("emp_pooja"), taskById("emp_sneha__buddy_lunch"), person("emp_sneha"))).toBe(true);
    expect(canUpdateTask(person("emp_pooja"), taskById("emp_sneha__posh_pii"), person("emp_sneha"))).toBe(false);
  });
  it("HR may update anything", () => {
    expect(canUpdateTask(person("emp_meera"), taskById("emp_kabir__kra"), person("emp_kabir"))).toBe(true);
  });
  it("only the joiner can submit their survey; only their manager writes manager notes", () => {
    expect(canAddFeedback(person("emp_sneha"), person("emp_sneha"), "day30_survey")).toBe(true);
    expect(canAddFeedback(person("emp_ananya"), person("emp_sneha"), "day30_survey")).toBe(false);
    expect(canAddFeedback(person("emp_rahul"), person("emp_sneha"), "manager_note")).toBe(false);
    expect(canAddFeedback(person("emp_rahul"), person("emp_aarav"), "manager_note")).toBe(true);
  });
  it("scopes who sees which joiners", () => {
    expect(visibleJoiners(person("emp_ananya"), people()).map((j) => j.id).sort()).toEqual(["emp_rohan", "emp_sneha"]);
    expect(visibleJoiners(person("emp_meera"), people())).toHaveLength(5);
    expect(visibleJoiners(person("emp_sneha"), people()).map((j) => j.id)).toEqual(["emp_sneha"]);
  });
});

describe("writes", () => {
  it("completing a task updates progress and logs an event", async () => {
    const before = progress((await loadSnapshot(store)).tasks.filter((t) => t.employee_id === "emp_sneha"));
    // People-Ops project: joiner-owned, no evidence step → completed straight away, labelled self-reported.
    await updateTaskStatus({ actorId: "emp_sneha", taskId: "emp_sneha__hr_project", status: "completed", source: "tab1" }, store);
    const snap = await loadSnapshot(store);
    expect(progress(snap.tasks.filter((t) => t.employee_id === "emp_sneha"))).toBeGreaterThan(before);
    expect(snap.events[0]).toMatchObject({ action: "task.status_changed", entity_id: "emp_sneha__hr_project", actor: "emp_sneha", source: "tab1" });
    expect(snap.events[0].before).toEqual({ status: "not_started" });
    expect(snap.tasks.find((t) => t.id === "emp_sneha__hr_project")!.verified_by).toBeNull();
  });

  it("rejects a forbidden update with 403 and writes nothing", async () => {
    const eventsBefore = mem.events.length;
    await expect(updateTaskStatus({ actorId: "emp_aarav", taskId: "emp_sneha__posh_pii", status: "completed" }, store)).rejects.toMatchObject({ status: 403 });
    expect(taskById("emp_sneha__posh_pii").status).toBe("not_started");
    expect(mem.events.length).toBe(eventsBefore);
  });

  it("adds a manager note with an event", async () => {
    await addFeedback({ actorId: "emp_rahul", employeeId: "emp_aarav", kind: "manager_note", rating: 4, text: "Great first month" }, store);
    const snap = await loadSnapshot(store);
    expect(snap.feedback.some((f) => f.employee_id === "emp_aarav" && f.kind === "manager_note")).toBe(true);
    expect(snap.events[0].action).toBe("feedback.added");
  });

  it("refuses a survey before it opens", async () => {
    // Kabir is on Day 12: the Day-30 survey is not open.
    await expect(addFeedback({ actorId: "emp_kabir", employeeId: "emp_kabir", kind: "day30_survey", rating: 4, text: "" }, store)).rejects.toMatchObject({ status: 409 });
  });

  it("moving the clock past Day 30 opens the Day-30 survey, and submitting it completes the task", async () => {
    const aaravTasks = () => (mem.tasks as unknown as Task[]).filter((t) => t.employee_id === "emp_aarav");
    expect(surveyOpen("day30_survey", aaravTasks(), "2026-12-23")).toBe(false); // Day 28
    mem.app_clock[0].today = "2026-12-27"; // Day 32
    expect(surveyOpen("day30_survey", aaravTasks(), "2026-12-27")).toBe(true);
    await addFeedback({ actorId: "emp_aarav", employeeId: "emp_aarav", kind: "day30_survey", rating: 4, text: "Good" }, store);
    expect(taskById("emp_aarav__survey30").status).toBe("completed");
    expect(surveyOpen("day30_survey", aaravTasks(), "2026-12-27")).toBe(false);
  });

  it("events are append-only", async () => {
    await expect(store.update("events", "ev_seed", { action: "x" })).rejects.toThrow(/append-only/);
  });
});

describe("time slider", () => {
  it("only HR can move the clock, and it is logged", async () => {
    await expect(setClock({ actorId: "emp_sneha", today: "2027-01-10" }, store)).rejects.toMatchObject({ status: 403 });
    await setClock({ actorId: "emp_meera", today: "2027-01-10" }, store);
    const snap = await loadSnapshot(store);
    expect(snap.today).toBe("2027-01-10");
    expect(snap.events[0]).toMatchObject({ action: "clock.moved", before: { today: "2026-12-23" }, after: { today: "2027-01-10" } });
  });

  it("anyone can reset the clock back to the demo date (but not move it elsewhere), and it is logged", async () => {
    await setClock({ actorId: "emp_meera", today: "2027-01-10" }, store);
    await expect(setClock({ actorId: "emp_ananya", today: "2027-02-01" }, store)).rejects.toMatchObject({ status: 403 });
    await setClock({ actorId: "emp_sneha", today: "2026-12-23" }, store);
    const snap = await loadSnapshot(store);
    expect(snap.today).toBe("2026-12-23");
    expect(snap.events[0]).toMatchObject({ action: "clock.moved", actor: "emp_sneha", after: { today: "2026-12-23" } });
  });
});
