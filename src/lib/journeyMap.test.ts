import { describe, expect, it } from "vitest";
import { ACTIVITY_KEYS } from "@/data/plan";
import { CERTIFICATE, roleTip, ROLE_TIPS, WELCOME_KIT } from "@/data/milestoneRewards";
import { buildSeed, EXPECTED_PROGRESS } from "@/data/seed";
import { journeyDay } from "@/lib/dates";
import { boxState, desktopPoints, hereAfter, journeyViewKey, journeyViews, MAP_BOXES, MAP_STAGES, mapMotion, mapNodes, mobilePoints, pathThrough, stopState } from "@/lib/journeyMap";
import { journeyRows, type JourneyRow } from "@/lib/journeyView";
import { progress } from "@/lib/rules";

const seed = buildSeed();
const today = "2026-12-23";
const person = (id: string) => seed.employees.find((e) => e.id === id)!;
const rowsOf = (id: string) => journeyRows(person(id), seed.tasks, seed.activities, today);
const statesOf = (id: string) => Object.fromEntries(rowsOf(id).map((r) => [r.key, stopState(r, today)]));
const openBoxes = (id: string) => MAP_BOXES.filter((b) => boxState(b, rowsOf(id)).open).map((b) => b.id);
const hereKey = (id: string) => {
  const nodes = mapNodes();
  const n = nodes[hereAfter(nodes, rowsOf(id), journeyDay(person(id).joining_date!, today))];
  return n.kind === "stop" ? n.key : n.kind;
};
const row = (over: Partial<JourneyRow["status"]>, start_date: string | null = "2026-12-01"): Pick<JourneyRow, "status" | "start_date"> => ({ status: { kind: "not_started", label: "", verified: false, overdue: false, awaiting: false, ...over }, start_date });

describe("Journey map: the same 22 activities, as a path", () => {
  it("four stages named after AceVector's pillars hold the 22 activities in plan order, then a Day-90 finish flag", () => {
    expect(MAP_STAGES.map((s) => s.label)).toEqual(["Pre-joining camp", "Month 1 · Understand & Connect", "Month 2 · Build", "Month 3 · Contribute"]);
    expect(MAP_STAGES.flatMap((s) => s.keys)).toEqual([...ACTIVITY_KEYS]);
    const nodes = mapNodes();
    expect(nodes.filter((n) => n.kind === "stop")).toHaveLength(22);
    expect(nodes.filter((n) => n.kind === "box")).toHaveLength(4);
    expect(nodes.at(-1)!.kind).toBe("finish");
    // Each box sits right after its milestone's stop.
    for (const b of MAP_BOXES) {
      const i = nodes.findIndex((n) => n.kind === "box" && n.box.id === b.id);
      expect(nodes[i - 1]).toMatchObject({ kind: "stop", key: b.after });
    }
  });

  it("is a view only: the seeded percentages are unchanged", () => {
    for (const [id, pct] of Object.entries(EXPECTED_PROGRESS)) expect(progress(seed.tasks.filter((t) => t.employee_id === id))).toBe(pct);
    expect(EXPECTED_PROGRESS).toEqual({ emp_aarav: 75, emp_priya: 45, emp_rohan: 90, emp_sneha: 35, emp_kabir: 60 });
  });
});

describe("stop status from task data", () => {
  it("completed / verified / in progress / overdue / not started / ahead", () => {
    expect(stopState(row({ kind: "completed" }), today)).toBe("completed");
    expect(stopState(row({ kind: "completed", verified: true }), today)).toBe("verified");
    expect(stopState(row({ kind: "in_progress" }), today)).toBe("in_progress");
    expect(stopState(row({ kind: "in_progress", overdue: true }), today)).toBe("overdue");
    expect(stopState(row({ kind: "not_started", overdue: true }), today)).toBe("overdue");
    expect(stopState(row({}), today)).toBe("not_started");
    expect(stopState(row({}, "2027-01-10"), today)).toBe("ahead");
    expect(stopState(row({ kind: "not_needed" }), today)).toBe("completed");
  });

  it("Sneha: pre-joining done except the calls, Month 1 overdue but setup, the Day-30 survey done, Months 2–3 ahead", () => {
    const s = statesOf("emp_sneha");
    expect(s.joining_docs).toBe("verified");
    expect(["welcome_email", "manager_brief", "success_measures", "readiness", "welcome_essentials", "workspace_setup", "survey30"].map((k) => s[k])).toEqual(Array(7).fill("completed"));
    expect(Object.keys(s).filter((k) => s[k] === "overdue")).toEqual(["mgr_buddy_calls", "business_orientation", "buddy_lunch", "support_directory", "posh_pii", "job_training", "kra", "role_shadowing", "functional_overview", "cohort_ceo", "go_live"]);
    expect([s.skip_level, s.milestone90, s.survey90]).toEqual(["ahead", "ahead", "ahead"]);
  });

  it("Rohan: everything through skip-level done, the 90-day check and survey still ahead", () => {
    const s = statesOf("emp_rohan");
    expect(Object.keys(s).filter((k) => s[k] !== "completed" && s[k] !== "verified")).toEqual(["milestone90", "survey90"]);
    expect(s.skip_level).toBe("verified");
  });
});

describe("You are here", () => {
  it("follows the last stop that has started by the joiner's day", () => {
    expect(hereKey("emp_sneha")).toBe("survey30"); // Day 31
    expect(hereKey("emp_rohan")).toBe("skip_level"); // Day 84: the 90-day check starts on Day 90
    expect(hereKey("emp_kabir")).toBe("job_training"); // Day 12: the KRA starts on Day 13
    expect(hereKey("emp_priya")).toBe("functional_overview"); // Day 17
    expect(hereKey("emp_aarav")).toBe("cohort_ceo"); // Day 28
  });
  it("sits on a stop, never on a box or the finish flag; before Day 1 it moves with the pre-joining stops", () => {
    const nodes = mapNodes();
    const rows = rowsOf("emp_sneha");
    expect(hereAfter(nodes, rows, 120)).toBe(nodes.findIndex((n) => n.kind === "stop" && n.key === "survey90"));
    expect(hereAfter(nodes, rows.map((r) => ({ ...r, start_day: r.start_day + 100 })), 0)).toBe(-1);
    const pre = hereAfter(nodes, rows, -3);
    expect(nodes[pre]).toMatchObject({ kind: "stop" });
    expect(MAP_STAGES[0].keys).toContain((nodes[pre] as { key: string }).key);
  });
});

describe("mystery boxes", () => {
  it("open only when every activity up to their milestone is completed", () => {
    expect(MAP_BOXES.map((b) => [b.id, b.after, b.reward])).toEqual([
      ["pre", "readiness", "tip"],
      ["d30", "go_live", "kit"],
      ["d45", "skip_level", "cohort"],
      ["d90", "milestone90", "certificate"],
    ]);
    expect(MAP_BOXES[0].requires).toEqual(ACTIVITY_KEYS.slice(0, 6));
    expect(MAP_BOXES[3].requires).toHaveLength(21);
  });
  it("Rohan has three open; Day 90 waits for his milestone check. Sneha's are all locked (the calls are still missing)", () => {
    expect(openBoxes("emp_rohan")).toEqual(["pre", "d30", "d45"]);
    expect(boxState(MAP_BOXES[3], rowsOf("emp_rohan")).missing).toEqual(["90-Day Milestone Check (People Partner)"]);
    expect(openBoxes("emp_sneha")).toEqual([]);
    expect(boxState(MAP_BOXES[0], rowsOf("emp_sneha")).missing).toEqual(["Manager & Buddy Calls"]);
    expect(openBoxes("emp_aarav")).toEqual(["pre"]);
    expect(openBoxes("emp_kabir")).toEqual(["pre"]);
    expect(openBoxes("emp_priya")).toEqual([]);
  });
  it("an in-progress or overdue activity keeps the box locked; completing it opens it", () => {
    const rows = rowsOf("emp_rohan");
    const done = rows.map((r) => (r.key === "milestone90" ? { ...r, status: { ...r.status, kind: "completed" as const } } : r));
    expect(boxState(MAP_BOXES[3], done).open).toBe(true);
    const progressing = rows.map((r) => (r.key === "milestone90" ? { ...r, status: { ...r.status, kind: "in_progress" as const } } : r));
    expect(boxState(MAP_BOXES[3], progressing).open).toBe(false);
  });
  it("reveal real things: a role tip from a past joiner, the welcome kit, the cohort invite, the certificate — never points", () => {
    expect(roleTip("Software Engineer", "Technology").from).toMatch(/Software Engineer/);
    expect(roleTip("CS Associate", "Customer Success").from).toMatch(/CS Associate/);
    expect(roleTip("Something new", "Technology").from).toMatch(/Technology/);
    expect(roleTip("Something new", "Finance")).toEqual(ROLE_TIPS.at(-1)!.tip);
    for (const e of seed.employees.filter((x) => x.role === "joiner")) expect(roleTip(e.designation, e.department).text.length).toBeGreaterThan(20);
    expect(WELCOME_KIT.pickup).toMatch(/Demo — not really sent/);
    expect(CERTIFICATE.note).toMatch(/Demo/);
    expect(seed.meetings.filter((m) => m.kind === "cohort")).toHaveLength(5);
    const text = JSON.stringify([ROLE_TIPS, WELCOME_KIT, CERTIFICATE]);
    expect(text).not.toMatch(/\bpoints?\b|score|leaderboard|rank/i);
  });
});

describe("toggle and motion", () => {
  it("joiners open on the map, managers and HR on the table, remembered separately", () => {
    expect(journeyViews(true)[0]).toBe("map");
    expect(journeyViews(false)[0]).toBe("table");
    expect(journeyViewKey(true)).not.toBe(journeyViewKey(false));
  });
  it("prefers-reduced-motion turns off the pulse and the box animation", () => {
    expect(mapMotion(true)).toEqual({ pulse: false, boxAnimation: false });
    expect(mapMotion(false)).toEqual({ pulse: true, boxAnimation: true });
  });
});

describe("layout", () => {
  it("wide: rows that wind left and right; narrow: one column running down", () => {
    const n = mapNodes().length;
    const d = desktopPoints(n).points;
    expect(d[1].x).toBeGreaterThan(d[0].x);
    expect(d[8].x).toBeLessThan(d[7].x); // second row runs back
    expect(new Set(d.map((p) => p.y)).size).toBe(Math.ceil(n / 7));
    const m = mobilePoints(n).points;
    expect(m.every((p, i) => i === 0 || p.y > m[i - 1].y)).toBe(true);
    expect(Math.max(...m.map((p) => p.x)) - Math.min(...m.map((p) => p.x))).toBeLessThan(30);
    expect(pathThrough(d)).toMatch(/^M [\d.]+ [\d.]+( (L|C) [-\d. ]+)+$/);
  });
});
