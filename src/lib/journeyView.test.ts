import { describe, expect, it } from "vitest";
import { ACTIVITY_KEYS, BASE_ACTIVITIES, buildTemplates } from "@/data/plan";
import { buildSeed, EXPECTED_PROGRESS } from "@/data/seed";
import { byDay90, BY_DAY_90, columnForDay, journeyRows, statusChip, timingLabel, youAreHere } from "@/lib/journeyView";
import { liveAiKeys, PLAN_AI } from "@/lib/planAi";
import { phaseProgress, progress } from "@/lib/rules";
import { briefChecks } from "@/lib/seedCheck";
import type { Employee, Task } from "@/lib/types";

/** AceVector's reference plan, exactly as given: title, phase, timing, what to expect. */
const REFERENCE: [string, "pre" | "onboarding" | "post", string, string][] = [
  ["Joining Documentation", "pre", "Before Day 1", "Complete your pre-joining formalities by uploading the required documents on the HRMS portal"],
  ["Welcome Email", "pre", "Before Day 1", "Your Day-1 plan, timing, venue and documents"],
  ["Manager Brief", "pre", "Before Day 1", "Your manager gets ready with your first projects"],
  ["Success Measures Defined", "pre", "Before Day 1", "Your manager defines what success looks like"],
  ["Manager & Buddy Calls", "pre", "Before Day 1", "A hello from your manager and buddy"],
  ["Pre-Joining Readiness", "pre", "Before Day 1", "Laptop, access, seat and joining kit ready"],
  ["Welcome & Joining Essentials", "onboarding", "Day 1", "Paperwork and joining formalities"],
  ["Business Orientation", "onboarding", "Day 1", "Company overview, policies and code of conduct"],
  ["Workspace & Systems Setup", "onboarding", "Day 1", "Laptop, tools and system access"],
  ["Meet Your Buddy & Team Lunch", "onboarding", "Day 1", "Your first friends at AceVector"],
  ["Employee Support Directory", "onboarding", "Day 1", "Who to reach for HR, Admin, IT and more"],
  ["POSH & PII Training", "onboarding", "Week 1", "A safe workplace and careful data handling"],
  ["Job-Specific Training", "onboarding", "Days 2–5", "Learn your role, step by step"],
  ["Performance & Success Alignment (KRA)", "onboarding", "Days 13–16", "Agree your goals with your manager"],
  ["Role Shadowing & Guided Practice", "onboarding", "Days 17–28", "Watch, try, then get feedback"],
  ["Functional Business Overview", "onboarding", "Weeks 3–4", "How our business and products fit together"],
  ["Week-4 Cohort: CEO & Unscripted", "onboarding", "Week 4", "See the business and leadership up close"],
  ["Go-Live, Certification & Welcome Kit", "onboarding", "Day 30", "You are ready to work independently"],
  ["30-Day Experience Survey", "post", "Post Day 30", "Tell us how your first 30 days went"],
  ["Skip-Level & Role Alignment Dialogues", "post", "Day 45", "Two-way talks on your role and growth with manager & skip level"],
  ["90-Day Milestone Check (People Partner)", "post", "Day 90", "Review progress, role clarity and next steps"],
  ["90-Day Experience Survey", "post", "Post Day 90", "Tell us how your first 90 days went"],
];

const seed = buildSeed();
const person = (id: string) => seed.employees.find((e) => e.id === id)!;
const task = (over: Partial<Task>): Task => ({ ...seed.tasks[0], status: "not_started", verified_by: null, verify: "none", due_date: "2026-12-30", ...over });

describe("AceVector's reference plan: 22 activities", () => {
  it("exactly the 22 activities, in order, with their phases, timings and what-to-expect lines", () => {
    expect(BASE_ACTIVITIES).toHaveLength(22);
    expect(BASE_ACTIVITIES.map((a) => a.key)).toEqual([...ACTIVITY_KEYS]);
    expect(BASE_ACTIVITIES.map((a) => [a.title, a.phase, timingLabel(a.start_day, a.end_day), a.what_to_expect])).toEqual(REFERENCE);
    expect(BASE_ACTIVITIES.filter((a) => a.phase === "pre").every((a) => a.end_day < 1)).toBe(true);
  });

  it("every department plan has all 22 with the same timings; department job training keeps its own name", () => {
    const { templates, activities } = buildTemplates();
    for (const t of templates) {
      const mine = activities.filter((a) => a.template_id === t.id);
      for (const def of BASE_ACTIVITIES) {
        const a = mine.find((x) => x.id === `${t.id}__${def.key}`);
        expect(a, `${t.id} ${def.key}`).toBeTruthy();
        expect([a!.phase, a!.start_day, a!.end_day]).toEqual([def.phase, def.start_day, def.end_day]);
      }
    }
    expect(activities.find((a) => a.id === "tpl_tech__job_training")!.title).toMatch(/^Technical Training/);
    expect(activities.find((a) => a.id === "tpl_cs__job_training")!.title).toBe("Customer Success Playbook Training");
  });

  it("KRA: owned by the manager, confirmed by the joiner; the Week-4 cohort is a meeting on every joiner's calendar", () => {
    const kra = BASE_ACTIVITIES.find((a) => a.key === "kra")!;
    expect([kra.owner_role, kra.verify]).toEqual(["manager", "joiner_confirm"]);
    for (const j of seed.employees.filter((e) => e.role === "joiner")) {
      const m = seed.meetings.find((x) => x.joiner_id === j.id && x.kind === "cohort");
      expect(m, j.id).toMatchObject({ title: "Week-4 cohort: CEO & Unscripted", task_id: `${j.id}__cohort_ceo` });
    }
    // Sneha missed hers: she joins the next session, with Priya's cohort (one session, not a clash).
    const sneha = seed.meetings.find((m) => m.id === "mt_sneha_cohort")!;
    const priya = seed.meetings.find((m) => m.id === "mt_priya_cohort")!;
    expect([sneha.date, sneha.start_time, sneha.status]).toEqual([priya.date, priya.start_time, "scheduled"]);
  });
});

describe("the brief's data stays exact", () => {
  it("progress is exactly 75 / 45 / 90 / 35 / 60", () => {
    for (const [id, pct] of Object.entries(EXPECTED_PROGRESS)) expect(progress(seed.tasks.filter((t) => t.employee_id === id)), id).toBe(pct);
    expect(EXPECTED_PROGRESS).toEqual({ emp_aarav: 75, emp_priya: 45, emp_rohan: 90, emp_sneha: 35, emp_kabir: 60 });
  });
  it("every scenario of the brief holds (the seed check check:progress runs live)", () => {
    const checks = briefChecks(seed.tasks, seed.feedback, seed.today);
    expect(checks.filter((c) => !c.ok)).toEqual([]);
    expect(checks.length).toBe(15);
  });
  it("phase-wise completion counts the new activities (support directory, KRA, cohort)", () => {
    const sneha = seed.tasks.filter((t) => t.employee_id === "emp_sneha");
    const p = phaseProgress(sneha);
    expect(p.pre.total).toBe(6);
    expect(p.onboarding.total).toBe(sneha.filter((t) => t.phase === "onboarding").length);
    for (const k of ["support_directory", "kra", "cohort_ceo"]) expect(sneha.find((t) => t.id === `emp_sneha__${k}`)!.phase).toBe("onboarding");
  });
});

describe("Your first 90 days — the table", () => {
  it("status chips: Completed (+ Verified where evidence applies), In progress, Not started; Overdue in red", () => {
    const today = "2026-12-23";
    expect(statusChip(task({ status: "completed", verify: "quiz", verified_by: "quiz" }), today)).toMatchObject({ kind: "completed", label: "Completed", verified: true, overdue: false });
    expect(statusChip(task({ status: "completed", verify: "none", verified_by: "seed" }), today)).toMatchObject({ kind: "completed", verified: false });
    expect(statusChip(task({ status: "in_progress", due_date: "2026-12-20" }), today)).toMatchObject({ kind: "in_progress", label: "In progress", overdue: true });
    expect(statusChip(task({ status: "awaiting_verification", due_date: "2026-12-20" }), today)).toMatchObject({ kind: "in_progress", awaiting: true, overdue: false });
    expect(statusChip(task({ status: "not_started", due_date: "2026-12-24" }), today)).toMatchObject({ kind: "not_started", label: "Not started", overdue: false });
    expect(statusChip(undefined, today)).toMatchObject({ kind: "not_started" });
  });

  it("Sneha's table: 22 rows in plan order, her own statuses, POSH and orientation overdue", () => {
    const rows = journeyRows(person("emp_sneha"), seed.tasks, seed.activities, seed.today);
    expect(rows.map((r) => r.key)).toEqual([...ACTIVITY_KEYS]);
    const by = (k: string) => rows.find((r) => r.key === k)!.status;
    expect(by("posh_pii")).toMatchObject({ kind: "not_started", overdue: true });
    expect(by("business_orientation")).toMatchObject({ kind: "not_started", overdue: true });
    expect(by("job_training")).toMatchObject({ kind: "in_progress", overdue: true });
    expect(by("survey30")).toMatchObject({ kind: "completed" });
    expect(by("milestone90")).toMatchObject({ kind: "not_started", overdue: false });
    expect(rows.every((r) => r.task_id === `emp_sneha__${r.key}`)).toBe(true);
  });

  it('"You are here": the joiner\'s day and its column, before Day 1 too', () => {
    expect(youAreHere(person("emp_sneha"), seed.today)).toEqual({ day: 31, column: "d31_60", label: "Day 31" });
    expect(youAreHere(person("emp_kabir"), seed.today)).toMatchObject({ day: 12, column: "w2" });
    const future: Employee = { ...person("emp_sneha"), joining_date: "2026-12-26" };
    expect(youAreHere(future, seed.today)).toEqual({ day: -3, column: "pre", label: "4 days to Day 1" });
    expect([columnForDay(1), columnForDay(7), columnForDay(8), columnForDay(30), columnForDay(61), columnForDay(95)]).toEqual(["w1", "w1", "w2", "w4", "d61_90", "d61_90"]);
  });

  it("the timeline bars cover the columns each activity spans", () => {
    const rows = journeyRows(person("emp_sneha"), seed.tasks, seed.activities, seed.today);
    const cols = (k: string) => rows.find((r) => r.key === k)!.columns;
    expect(cols("joining_docs")).toEqual(["pre"]);
    expect(cols("kra")).toEqual(["w2", "w3"]);
    expect(cols("functional_overview")).toEqual(["w3", "w4"]);
    expect(cols("skip_level")).toEqual(["d31_60"]);
    expect(cols("survey90")).toEqual(["d61_90"]);
  });

  it("the AI column shows a line only for live rows", () => {
    expect(Object.keys(PLAN_AI).sort()).toEqual([...ACTIVITY_KEYS].sort());
    const rows = journeyRows(person("emp_sneha"), seed.tasks, seed.activities, seed.today);
    for (const r of rows) expect(r.ai, r.key).toBe(PLAN_AI[r.key].live ? PLAN_AI[r.key].ai : null);
    expect(liveAiKeys()).toEqual(["joining_docs", "welcome_email", "manager_brief", "success_measures", "mgr_buddy_calls", "readiness", "business_orientation", "buddy_lunch", "support_directory", "posh_pii", "job_training", "kra", "survey30", "milestone90", "survey90"]);
    expect(rows.filter((r) => r.ai === null).map((r) => r.key)).toEqual(["welcome_essentials", "workspace_setup", "role_shadowing", "functional_overview", "cohort_ceo", "go_live", "skip_level"]);
  });
});

describe("By Day 90, you will…", () => {
  it("four outcomes, each built by four reference activities, none twice", () => {
    expect(BY_DAY_90.map((o) => o.label)).toEqual(["Know the business", "Know your people", "Own your role", "Be ready to make an impact"]);
    const keys = BY_DAY_90.flatMap((o) => o.keys);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every((k) => (ACTIVITY_KEYS as readonly string[]).includes(k))).toBe(true);
  });
  it("rings from the joiner's own data: completed + ½ in progress", () => {
    const s = byDay90(person("emp_sneha"), seed.tasks);
    expect(s.map((o) => [o.id, o.pct, o.done, o.total])).toEqual([["business", 0, 0, 4], ["people", 0, 0, 4], ["role", 13, 0, 4], ["impact", 50, 2, 4]]);
    const r = byDay90(person("emp_rohan"), seed.tasks);
    expect(r.find((o) => o.id === "role")!.pct).toBe(100);
  });
});
