import { describe, expect, it } from "vitest";
import { buildSeed, DEMO_TODAY, EXPECTED_PROGRESS } from "@/data/seed";
import { BASE_ACTIVITIES } from "@/data/plan";
import { addDays, diffDays, journeyDay } from "./dates";
import { matchTemplate } from "./journey";
import { byUrgency, dueSoon, expectedProgress, isOverdue, outcomeProgress, overdueTasks, phaseProgress, progress, surveyOpen, surveyResubmittable, thisWeek } from "./rules";
import type { Task } from "./types";

const seed = buildSeed();
const tasksOf = (id: string) => seed.tasks.filter((t) => t.employee_id === id);
const task = (over: Partial<Task>): Task => ({
  id: "t", employee_id: "e", activity_id: null, title: "T", phase: "onboarding", owner_role: "joiner", owner_id: "e",
  mandatory: false, tags: [], start_date: "2026-01-01", due_date: "2026-01-05", status: "not_started",
  completed_at: null, updated_by: null, origin: "template", verify: "none", verified_by: null, verified_at: null, opened_docs: [], opened_at: null, time_spent_s: 0, ...over,
});

describe("seed matches the brief", () => {
  it("has exactly 22 activities in the base plan", () => {
    expect(BASE_ACTIVITIES).toHaveLength(22);
    expect(seed.activities.filter((a) => a.template_id === "tpl_default")).toHaveLength(22);
  });

  it.each(Object.entries(EXPECTED_PROGRESS))("computed progress for %s is %i%% at the demo date", (id, pct) => {
    expect(progress(tasksOf(id))).toBe(pct);
  });

  it("gives every joiner the template of their department", () => {
    const tplOf = (id: string) => seed.activities.find((a) => a.id === tasksOf(id)[0].activity_id)!.template_id;
    expect(tplOf("emp_aarav")).toBe("tpl_tech");
    expect(tplOf("emp_rohan")).toBe("tpl_hr");
    expect(tplOf("emp_kabir")).toBe("tpl_cs");
  });

  it("has Sneha's POSH training and business orientation overdue", () => {
    const overdue = overdueTasks(tasksOf("emp_sneha"), DEMO_TODAY).map((t) => t.id);
    expect(overdue).toContain("emp_sneha__posh_pii");
    expect(overdue).toContain("emp_sneha__business_orientation");
  });

  it("has nothing overdue for Aarav, Rohan and Kabir", () => {
    for (const id of ["emp_aarav", "emp_rohan", "emp_kabir"]) expect(overdueTasks(tasksOf(id), DEMO_TODAY)).toEqual([]);
  });

  it("has no manager note for Aarav", () => {
    expect(seed.feedback.some((f) => f.employee_id === "emp_aarav" && f.kind === "manager_note")).toBe(false);
  });
});

describe("progress", () => {
  it("is 0 for no tasks", () => expect(progress([])).toBe(0));
  it("counts in-progress as half", () => {
    expect(progress([task({ status: "completed" }), task({ status: "in_progress" }), task({}), task({})])).toBe(38);
  });
  it("rises when a task is completed", () => {
    const list = tasksOf("emp_sneha");
    const before = progress(list);
    const after = progress(list.map((t) => (t.id === "emp_sneha__posh_pii" ? { ...t, status: "completed" as const } : t)));
    expect(after).toBeGreaterThan(before);
  });
  it("splits by phase", () => {
    const p = phaseProgress(tasksOf("emp_rohan"));
    expect(p.pre.pct).toBe(100);
    expect(p.post.total).toBe(5);
  });
  it("feeds four outcome rings", () => {
    const rings = outcomeProgress(tasksOf("emp_aarav"));
    expect(rings.map((r) => r.tag)).toEqual(["business", "people", "role", "impact"]);
    rings.forEach((r) => expect(r.pct).toBeGreaterThanOrEqual(0));
  });
  it("expected progress counts tasks due by today", () => {
    expect(expectedProgress([task({ due_date: "2026-01-01" }), task({ due_date: "2026-02-01" })], "2026-01-10")).toBe(50);
  });
});

describe("overdue", () => {
  it("is overdue only when open and past due", () => {
    expect(isOverdue(task({ due_date: "2026-01-05" }), "2026-01-06")).toBe(true);
    expect(isOverdue(task({ due_date: "2026-01-05" }), "2026-01-05")).toBe(false);
    expect(isOverdue(task({ due_date: "2026-01-05", status: "completed" }), "2026-01-09")).toBe(false);
  });
  it("this week includes overdue and upcoming tasks only", () => {
    const list = [task({ id: "a", due_date: "2026-01-01" }), task({ id: "b", start_date: "2026-01-12", due_date: "2026-01-13" }), task({ id: "c", start_date: "2026-03-01", due_date: "2026-03-02" })];
    expect(thisWeek(list, "2026-01-10").map((t) => t.id)).toEqual(["a", "b"]);
  });
});

describe("dates", () => {
  it("adds and diffs days across month ends", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(diffDays("2026-12-30", "2027-01-02")).toBe(3);
  });
  it("Day 0 is the joining date", () => expect(journeyDay("2026-12-01", "2026-12-01")).toBe(0));
});

describe("template matching", () => {
  const templates = seed.templates;
  it("matches by department, case-insensitively", () => {
    expect(matchTemplate({ department: "technology", designation: "X" }, templates).id).toBe("tpl_tech");
  });
  it("falls back to the default plan", () => {
    expect(matchTemplate({ department: "Finance", designation: "Analyst" }, templates).id).toBe("tpl_default");
  });
  it("prefers department + designation over department", () => {
    const withDesig = [...templates, { id: "tpl_pm", name: "PM", match_rules: { department: "Technology", designation: "Product Manager" }, is_default: false }];
    expect(matchTemplate({ department: "Technology", designation: "Product Manager" }, withDesig).id).toBe("tpl_pm");
    expect(matchTemplate({ department: "Technology", designation: "Software Engineer" }, withDesig).id).toBe("tpl_tech");
  });
});

describe("urgency", () => {
  it("puts overdue mandatory first, then most late, then by due date, completed last", () => {
    const list = [
      task({ id: "done", status: "completed", due_date: "2026-01-01" }),
      task({ id: "future", due_date: "2026-02-01" }),
      task({ id: "late2", due_date: "2026-01-08" }),
      task({ id: "late9", due_date: "2026-01-01" }),
      task({ id: "lateMandatory", due_date: "2026-01-09", mandatory: true }),
    ];
    expect([...list].sort(byUrgency("2026-01-10")).map((t) => t.id)).toEqual(["lateMandatory", "late9", "late2", "future", "done"]);
  });
});

describe("due this week vs overdue", () => {
  it("never counts a task in both", () => {
    const seed = buildSeed();
    for (const e of seed.employees.filter((x) => x.role === "joiner")) {
      const tasks = seed.tasks.filter((t) => t.employee_id === e.id);
      const soon = new Set(dueSoon(tasks, DEMO_TODAY).map((t) => t.id));
      expect(overdueTasks(tasks, DEMO_TODAY).some((t) => soon.has(t.id))).toBe(false);
    }
  });

  it("includes today and day +7, excludes day +8 and completed tasks", () => {
    const base = buildSeed().tasks[0];
    const mk = (id: string, due: string, status: "not_started" | "completed" = "not_started") => ({ ...base, id, due_date: due, start_date: "2026-12-01", status, completed_at: null });
    const ids = dueSoon([mk("a", "2026-12-23"), mk("b", "2026-12-30"), mk("c", "2026-12-31"), mk("d", "2026-12-24", "completed"), mk("e", "2026-12-22")], "2026-12-23").map((t) => t.id);
    expect(ids).toEqual(["a", "b"]);
  });

  it("Sneha's 'Due this week' differs from her overdue count at the demo date", () => {
    const tasks = buildSeed().tasks.filter((t) => t.employee_id === "emp_sneha");
    expect(dueSoon(tasks, DEMO_TODAY).length).not.toBe(overdueTasks(tasks, DEMO_TODAY).length);
  });
});

describe("Day-30 survey: open, then answerable again", () => {
  it("open before it's submitted; answerable again only after (Day-30 only, never before its window)", () => {
    const rohan = tasksOf("emp_rohan"); // Day 84, Day-30 submitted
    const aarav = tasksOf("emp_aarav"); // Day 28, window not open
    expect(surveyOpen("day30_survey", rohan, DEMO_TODAY)).toBe(false);
    expect(surveyResubmittable("day30_survey", rohan, DEMO_TODAY)).toBe(true);
    expect(surveyResubmittable("day30_survey", aarav, DEMO_TODAY)).toBe(false);
    expect(surveyOpen("day30_survey", aarav, DEMO_TODAY)).toBe(false);
    expect(surveyResubmittable("day90_survey", rohan.map((t) => (t.id.endsWith("__survey90") ? { ...t, status: "completed" as const, start_date: DEMO_TODAY } : t)), DEMO_TODAY)).toBe(false);
  });
});
