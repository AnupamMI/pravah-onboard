import { describe, expect, it } from "vitest";
import { buildSeed, DEMO_TODAY } from "@/data/seed";
import { addDays } from "./dates";
import { bandOf, computeHealth, HEALTH } from "./health";
import { overdueTrend } from "./rules";
import type { Feedback, Task } from "./types";

const seed = buildSeed();
const joiner = (id: string) => seed.employees.find((e) => e.id === id)!;
const tasksOf = (id: string) => seed.tasks.filter((t) => t.employee_id === id);
const health = (id: string, today = DEMO_TODAY, tasks = tasksOf(id), feedback: Feedback[] = seed.feedback) =>
  computeHealth(joiner(id), tasks, feedback, today);

describe("health score at the demo date", () => {
  it("flags Sneha as Needs support", () => expect(health("emp_sneha").band).toBe("needs_support"));
  it("puts Priya on Watch", () => expect(health("emp_priya").band).toBe("watch"));
  it.each(["emp_aarav", "emp_rohan", "emp_kabir"])("keeps %s On track", (id) => expect(health(id).band).toBe("on_track"));

  it("explains every point: signals sum to 100 − score", () => {
    for (const id of ["emp_aarav", "emp_priya", "emp_rohan", "emp_sneha", "emp_kabir"]) {
      const h = health(id);
      const sum = h.signals.reduce((s, x) => s + x.points, 0);
      expect(100 + sum).toBe(h.score);
    }
  });

  it("calibrates Sneha to needs-support at the demo date, never below the floor (not zero)", () => {
    // Round 3 adds the expectation-gap signal (and, with pulses, belonging), so she now sits at the floor.
    const h = health("emp_sneha");
    expect(h.score).toBeGreaterThanOrEqual(HEALTH.FLOOR);
    expect(h.score).toBeLessThanOrEqual(35);
    expect(h.band).toBe("needs_support");
  });

  it("names Sneha's POSH-type overdue compliance and her low survey", () => {
    const keys = health("emp_sneha").signals.map((s) => s.key);
    expect(keys).toContain("mandatory_overdue");
    expect(keys).toContain("survey");
  });

  it("flags Aarav's missing manager feedback", () => {
    expect(health("emp_aarav").signals.map((s) => s.key)).toContain("manager_feedback");
  });

  it("flags Rohan's 90-day milestone without prep", () => {
    expect(health("emp_rohan").signals.find((s) => s.key === "milestone")?.points).toBe(-HEALTH.MILESTONE_UNPREPARED);
  });
});

describe("health reacts to changes", () => {
  it("completing an overdue compliance task raises health", () => {
    const before = health("emp_sneha").score;
    const tasks = tasksOf("emp_sneha").map((t) => (t.id === "emp_sneha__posh_pii" ? { ...t, status: "completed" as const } : t));
    expect(health("emp_sneha", DEMO_TODAY, tasks).score).toBeGreaterThan(before);
  });

  it("a low Day-30 survey lowers health", () => {
    const before = health("emp_rohan").score;
    const low: Feedback = { id: "x", employee_id: "emp_rohan", author_id: "emp_rohan", kind: "day90_survey", rating: 1, text: "", created_at: "2099-01-01T00:00:00Z" };
    expect(health("emp_rohan", DEMO_TODAY, tasksOf("emp_rohan"), [...seed.feedback, low]).score).toBe(before - HEALTH.SURVEY_PENALTY[1]);
  });

  it("adding the manager note clears the feedback signal", () => {
    const note: Feedback = { id: "n", employee_id: "emp_aarav", author_id: "emp_rahul", kind: "manager_note", rating: 4, text: "ok", created_at: "2026-12-23T10:00:00Z" };
    expect(health("emp_aarav", DEMO_TODAY, tasksOf("emp_aarav"), [...seed.feedback, note]).signals.map((s) => s.key)).not.toContain("manager_feedback");
  });

  it("moving the clock forward makes Kabir's open tasks overdue and lowers health", () => {
    expect(health("emp_kabir", addDays(DEMO_TODAY, 30)).score).toBeLessThan(health("emp_kabir").score);
  });

  it("caps penalties so the score stays within the floor and 100", () => {
    const h = health("emp_sneha", addDays(DEMO_TODAY, 200));
    expect(h.score).toBeGreaterThanOrEqual(HEALTH.FLOOR);
    expect(h.score).toBeLessThanOrEqual(100);
  });

  it("never drops any joiner below the floor at any time-slider date (Day −7 … 95)", () => {
    for (const id of ["emp_aarav", "emp_priya", "emp_rohan", "emp_sneha", "emp_kabir"]) {
      const join = joiner(id).joining_date!;
      for (let d = -7; d <= 95; d++) {
        const h = health(id, addDays(join, d));
        expect(h.score).toBeGreaterThanOrEqual(HEALTH.FLOOR);
        expect(100 + h.signals.reduce((s, x) => s + x.points, 0)).toBe(h.score);
      }
    }
  });

  it("shows the floor as its own Why line, so the breakdown still sums to 100 − score", () => {
    const tasks: Task[] = tasksOf("emp_sneha").map((t) => ({ ...t, status: "not_started" as const, completed_at: null }));
    const worst: Feedback = { id: "w", employee_id: "emp_sneha", author_id: "emp_sneha", kind: "day30_survey", rating: 1, text: "", created_at: "2099-01-01T00:00:00Z" };
    const h = health("emp_sneha", addDays(DEMO_TODAY, 40), tasks, [worst]);
    const floor = h.signals.find((s) => s.key === "floor");
    expect(h.score).toBe(HEALTH.FLOOR);
    expect(floor?.points).toBeGreaterThan(0);
    expect(100 + h.signals.reduce((s, x) => s + x.points, 0)).toBe(HEALTH.FLOOR);
  });

  it("adds no floor line when the score is above it", () => {
    expect(health("emp_sneha").signals.map((s) => s.key)).not.toContain("floor");
  });
});

describe("bands and trend", () => {
  it("band thresholds", () => {
    expect(bandOf(75)).toBe("on_track");
    expect(bandOf(74)).toBe("watch");
    expect(bandOf(50)).toBe("watch");
    expect(bandOf(49)).toBe("needs_support");
  });

  it("overdue trend counts tasks open past due on each day", () => {
    const t = (over: Partial<Task>): Task => ({ id: "t", employee_id: "e", activity_id: null, title: "T", phase: "onboarding", owner_role: "joiner", owner_id: "e", mandatory: false, tags: [], start_date: "2026-01-01", due_date: "2026-01-05", status: "not_started", completed_at: null, updated_by: null, origin: "template", verify: "none", verified_by: null, verified_at: null, opened_docs: [], opened_at: null, time_spent_s: 0, ...over });
    const trend = overdueTrend([t({}), t({ status: "completed", completed_at: "2026-01-07T09:00:00Z" })], "2026-01-09", 5);
    expect(trend.map((x) => x.overdue)).toEqual([0, 2, 1, 1, 1]);
  });
});

describe("who needs attention", () => {
  it("lists Sneha first with concrete actions, skips healthy joiners", async () => {
    const { whoNeedsAttention } = await import("./attention");
    const items = ["emp_aarav", "emp_priya", "emp_rohan", "emp_sneha", "emp_kabir"].map((id) => ({ joiner: joiner(id), health: health(id) }));
    const list = whoNeedsAttention(items);
    expect(list[0].joiner.id).toBe("emp_sneha");
    expect(list[0].actions.length).toBeGreaterThan(0);
    expect(list.map((a) => a.joiner.id)).not.toContain("emp_kabir");
    expect(list.map((a) => a.joiner.id)).toContain("emp_aarav"); // missing manager note is −10
  });
});
