import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { buildTemplates } from "@/data/plan";
import { DEMO_TODAY } from "@/data/constants";
import { content, queueFor, runsFor } from "@/lib/agents/view";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { addDays } from "@/lib/dates";
import { findConflicts, isWeekend, nextWorkingDay } from "@/lib/meetings";
import { describeMatch, matchTemplate } from "@/lib/journey";
import { isOverdue } from "@/lib/rules";
import type { Meeting, Task } from "@/lib/types";
import { runAgents } from "./agents";
import { addJoiner, removeJoiner } from "./joiners";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "./store";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "off", chat: () => Promise.reject(new Error("off")) };
let mem: ReturnType<typeof freshMemory>;
let store: Store;
beforeEach(() => {
  mem = freshMemory();
  store = memoryStore(mem);
});
const base = { actorId: "emp_meera", name: "Tara Kulkarni", department: "Product", designation: "Associate Product Manager", managerId: "emp_kavya", buddyId: "emp_arjun", joiningDate: addDays(DEMO_TODAY, 3) };

describe("Product template matching", () => {
  const { templates } = buildTemplates();
  const pick = (department: string, designation: string) => matchTemplate({ department, designation }, templates).id;
  it("picks Product for department Product or a designation containing “Product Manager”", () => {
    expect(pick("Product", "Product Designer")).toBe("tpl_product");
    expect(pick("Technology", "Senior Product Manager")).toBe("tpl_product");
    expect(pick("Growth", "associate product manager")).toBe("tpl_product");
  });
  it("doesn't steal other joiners", () => {
    expect(pick("Technology", "Product Engineer")).toBe("tpl_tech");
    expect(pick("HR", "People Operations Associate")).toBe("tpl_hr");
    expect(pick("Finance", "Analyst")).toBe("tpl_default");
  });
  it("is data: Product activities exist with phases, owners and day offsets", () => {
    const { activities } = buildTemplates();
    const product = activities.filter((a) => a.template_id === "tpl_product");
    for (const title of ["Product Discovery Shadowing", "Customer Interview Sit-in", "Roadmap & Metrics Walkthrough", "PRD Writing Practice"]) {
      const a = product.find((x) => x.title === title)!;
      expect(a, title).toBeTruthy();
      expect(a.end_day).toBeGreaterThanOrEqual(a.start_day);
    }
    expect(product.length).toBe(activities.filter((a) => a.template_id === "tpl_default").length + 4);
    expect(describeMatch(templates.find((t) => t.id === "tpl_product")!.match_rules)).toBe("department = Product or designation contains “Product Manager”");
  });
});

describe("Add new joiner", () => {
  it("creates the joiner with every task of the matched template, owned and dated", async () => {
    const res = await addJoiner(base, store);
    expect(res.template.id).toBe("tpl_product");
    const snap = await loadSnapshot(store);
    const j = snap.employees.find((e) => e.id === res.joiner.id)!;
    expect(j).toMatchObject({ role: "joiner", manager_id: "emp_kavya", buddy_id: "emp_arjun", demo_added: true });
    const tasks = snap.tasks.filter((t) => t.employee_id === j.id);
    expect(tasks).toHaveLength(res.tasks);
    expect(tasks.length).toBe(snap.activities.filter((a) => a.template_id === "tpl_product").length);
    expect(tasks.find((t) => t.title === "Roadmap & Metrics Walkthrough")!.owner_id).toBe("emp_kavya");
    expect(tasks.find((t) => t.title === "Product Discovery Shadowing")!.owner_id).toBe("emp_arjun");
    expect(tasks.find((t) => t.title === "Pre-Joining Readiness")!).toMatchObject({ owner_role: "it", owner_id: null });
    // Added 3 days ahead: nothing starts overdue — late pre-joining work is fitted into the days left.
    expect(tasks.filter((t) => isOverdue(t, snap.today))).toHaveLength(0);
    expect(tasks.filter((t) => t.phase === "pre").every((t) => t.due_date < j.joining_date!)).toBe(true);
    expect(snap.events.some((e) => e.action === "joiner.added" && e.entity_id === j.id)).toBe(true);
  });

  it("a new joiner's meetings double-book nobody — also when they join on a weekend (day 0 and day 1 fall on one Monday)", async () => {
    const before = findConflicts(await store.all<Meeting>("meetings"));
    expect(isWeekend(base.joiningDate)).toBe(true); // the form's default "in 3 days" is Saturday 26 Dec
    const r = await addJoiner(base, store);
    const all = await store.all<Meeting>("meetings");
    const mine = all.filter((m) => m.joiner_id === r.joiner.id);
    expect(mine.length).toBeGreaterThan(10);
    // Only the demo's deliberate clash (Ananya, Sneha's 1:1 on Rohan's Day-90 check) — nothing new.
    expect(findConflicts(all)).toEqual(before);
    for (const m of mine) expect(isWeekend(m.date), m.title).toBe(false);
    const intro = mine.find((m) => m.kind === "team_intro")!;
    const welcome = mine.find((m) => m.kind === "hr_session")!;
    expect(intro.date === welcome.date && intro.start_time < welcome.end_time && welcome.start_time < intro.end_time).toBe(false);
  });
  it("the Add joiner form's default joining date is the next working day — no weekend, no holiday", () => {
    expect(nextWorkingDay(DEMO_TODAY)).toBe("2026-12-24"); // Wed 23 Dec → Thu 24 Dec
    expect(nextWorkingDay("2026-12-24")).toBe("2026-12-28"); // Christmas Friday + the weekend skipped
    expect(nextWorkingDay("2026-12-31")).toBe("2027-01-04"); // New Year's Day + the weekend skipped
    expect(nextWorkingDay("2027-01-04")).toBe("2027-01-05");
    const form = readFileSync("src/components/AddJoiner.tsx", "utf8");
    expect(form).toContain("useState(() => nextWorkingDay(snap.today))");
  });
  it("validates: HR only, buddy in the department, no past date, no duplicate name", async () => {
    await expect(addJoiner({ ...base, actorId: "emp_ananya" }, store)).rejects.toMatchObject({ status: 403 });
    await expect(addJoiner({ ...base, buddyId: "emp_pooja" }, store)).rejects.toMatchObject({ status: 400 });
    await expect(addJoiner({ ...base, joiningDate: addDays(DEMO_TODAY, -1) }, store)).rejects.toMatchObject({ status: 400 });
    await expect(addJoiner({ ...base, managerId: "emp_pooja" }, store)).rejects.toMatchObject({ status: 400 });
    await addJoiner(base, store);
    await expect(addJoiner(base, store)).rejects.toMatchObject({ status: 409 });
  });

  it("removes only demo joiners, with their tasks and proposals", async () => {
    const res = await addJoiner(base, store);
    await runAgents({ trigger: "new_joiner", actorId: "emp_meera", joinerIds: [res.joiner.id] }, store, OFFLINE);
    await expect(removeJoiner({ actorId: "emp_meera", employeeId: "emp_sneha" }, store)).rejects.toMatchObject({ status: 403 });
    await removeJoiner({ actorId: "emp_meera", employeeId: res.joiner.id }, store);
    const snap = await loadSnapshot(store);
    expect(snap.employees.some((e) => e.id === res.joiner.id)).toBe(false);
    expect(snap.tasks.some((t) => t.employee_id === res.joiner.id)).toBe(false);
    expect(snap.nudges.some((n) => n.employee_id === res.joiner.id)).toBe(false);
  });
});

describe("Pre-joining check for a joiner added 3 days ahead", () => {
  it("proposes reminders to IT, the manager and HR, with the board line", async () => {
    const res = await addJoiner(base, store);
    const run = await runAgents({ trigger: "new_joiner", actorId: "emp_meera", joinerIds: [res.joiner.id], detail: res.joiner.name }, store, OFFLINE);
    const snap = await loadSnapshot(store);
    const meera = snap.employees.find((e) => e.id === "emp_meera")!;
    const mine = queueFor(snap, meera).filter((n) => n.employee_id === res.joiner.id);
    expect(mine.map((n) => n.recipient_role).sort()).toEqual(["hr", "it", "manager"]);
    expect(mine.every((n) => n.status === "proposed" && n.reason.startsWith("prejoin:"))).toBe(true);
    const manager = mine.find((n) => n.recipient_role === "manager")!;
    expect(manager.signals.items.map((s) => s.label)).toEqual(expect.arrayContaining(["Manager Brief", "Success Measures Defined"]));
    const lines = runsFor(snap, meera).find((r) => r.run_id === run.run_id)!.lines.map((l) => content(l).text ?? "");
    expect(lines).toContain("3 days before Day 1 for Tara: laptop & access not ready — drafting reminder to IT.");
    expect(lines.some((l) => l.startsWith("3 days before Day 1 for Tara: welcome email not sent — drafting reminder to Meera"))).toBe(true);
    expect(lines.some((l) => /Picked|Product/.test(l))).toBe(false); // notes are passed by the route, not invented
  });

  it("doesn't fire 4 days ahead or once IT has the laptop ready", async () => {
    const res = await addJoiner({ ...base, joiningDate: addDays(DEMO_TODAY, 4) }, store);
    await runAgents({ trigger: "new_joiner", actorId: "emp_meera", joinerIds: [res.joiner.id] }, store, OFFLINE);
    let snap = await loadSnapshot(store);
    expect(snap.nudges.filter((n) => n.employee_id === res.joiner.id && n.reason.startsWith("prejoin:"))).toHaveLength(0);

    (mem.app_clock[0] as { today: string }).today = addDays(DEMO_TODAY, 1);
    const ready = (mem.tasks as unknown as Task[]).find((t) => t.id === `${res.joiner.id}__readiness`)!;
    ready.status = "completed";
    ready.completed_at = `${addDays(DEMO_TODAY, 1)}T09:00:00.000Z`;
    await runAgents({ trigger: "manual", actorId: "emp_meera", joinerIds: [res.joiner.id] }, store, OFFLINE);
    snap = await loadSnapshot(store);
    const roles = snap.nudges.filter((n) => n.employee_id === res.joiner.id && n.status === "proposed").map((n) => n.recipient_role);
    expect(roles).not.toContain("it");
    expect(roles).toEqual(expect.arrayContaining(["manager", "hr"]));
  });
});

