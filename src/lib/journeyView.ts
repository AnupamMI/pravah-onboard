// "Your first 90 days" — AceVector's reference plan as one joiner's table: timing, timeline columns, status chips,
// "You are here", and the four By-Day-90 outcomes. Pure: rules only, from the joiner's own tasks.
import { ACTIVITY_KEYS, BASE_ACTIVITIES, type ActivityKey } from "@/data/plan";
import { journeyDay } from "./dates";
import { aiLine } from "./planAi";
import { isOverdue, RULES } from "./rules";
import type { Employee, Phase, Task, TemplateActivity } from "./types";

export const PHASE_BAND: Record<Phase, { label: string; when: string }> = {
  pre: { label: "Pre-onboarding", when: "Before Day 1" },
  onboarding: { label: "Onboarding", when: "Day 1–30" },
  post: { label: "Post-onboarding", when: "Day 30–90" },
};

/** The timeline columns; Day ranges inclusive. Post-Day-90 surveys sit in the last column. */
export const TIMELINE = [
  { id: "pre", label: "Before D1", from: -Infinity, to: 0 },
  { id: "w1", label: "W1", from: 1, to: 7 },
  { id: "w2", label: "W2", from: 8, to: 14 },
  { id: "w3", label: "W3", from: 15, to: 21 },
  { id: "w4", label: "W4", from: 22, to: 30 },
  { id: "d31_60", label: "D31–60", from: 31, to: 60 },
  { id: "d61_90", label: "D61–90", from: 61, to: Infinity },
] as const;
export type ColumnId = (typeof TIMELINE)[number]["id"];

/** The reference plan's wording for an activity's timing ("Day 1", "Week 1", "Days 13–16", "Post Day 30"…). */
export function timingLabel(start: number, end: number): string {
  if (end < 1) return "Before Day 1";
  if (start === 31 || (start > 30 && start <= 35 && end <= 35)) return "Post Day 30";
  if (start > 90) return "Post Day 90";
  if (start === end) return `Day ${start}`;
  if (start === 1 && end === 7) return "Week 1";
  if (start === 22 && end === 28) return "Week 4";
  if (start === 15 && end === 28) return "Weeks 3–4";
  return `Days ${start}–${end}`;
}

/** Which timeline columns an activity spans. */
export const columnsOf = (start: number, end: number): ColumnId[] => TIMELINE.filter((c) => start <= c.to && end >= c.from).map((c) => c.id);
/** The column for a journey day ("You are here"). */
export const columnForDay = (day: number): ColumnId => TIMELINE.find((c) => day >= c.from && day <= c.to)!.id;

export type ChipKind = "not_started" | "in_progress" | "completed" | "not_needed";
export interface StatusChip {
  kind: ChipKind;
  label: string;
  /** Completed with evidence (a knowledge check, a confirmation, HR's approval, a survey, or the seed's). */
  verified: boolean;
  /** Open and past its due date (red). */
  overdue: boolean;
  /** Marked done, waiting for the counterpart. */
  awaiting: boolean;
}

export function statusChip(task: Task | undefined, today: string): StatusChip {
  if (!task) return { kind: "not_started", label: "Not started", verified: false, overdue: false, awaiting: false };
  const overdue = isOverdue(task, today);
  if (task.status === "completed") return { kind: "completed", label: "Completed", verified: task.verify !== "none" && !!task.verified_by, overdue: false, awaiting: false };
  if (task.status === "not_needed") return { kind: "not_needed", label: "Not needed", verified: false, overdue: false, awaiting: false };
  if (task.status === "in_progress" || task.status === "awaiting_verification") return { kind: "in_progress", label: "In progress", verified: false, overdue, awaiting: task.status === "awaiting_verification" };
  return { kind: "not_started", label: "Not started", verified: false, overdue, awaiting: false };
}

export interface JourneyRow {
  key: ActivityKey;
  phase: Phase;
  /** The joiner's own task title (department job training keeps its name), else the plan's. */
  title: string;
  what: string;
  /** Shown only when this activity's AI line is live (src/lib/planAi.ts). */
  ai: string | null;
  timing: string;
  start_day: number;
  end_day: number;
  /** The joiner's own dates (null without a task). */
  start_date: string | null;
  due_date: string | null;
  columns: ColumnId[];
  task_id: string | null;
  status: StatusChip;
}

/** The 22 rows for one joiner, in plan order. */
export function journeyRows(joiner: Employee, tasks: Task[], activities: TemplateActivity[], today: string): JourneyRow[] {
  const mine = tasks.filter((t) => t.employee_id === joiner.id);
  return ACTIVITY_KEYS.map((key) => {
    const def = BASE_ACTIVITIES.find((a) => a.key === key)!;
    const task = mine.find((t) => t.id === `${joiner.id}__${key}`);
    const act = task ? activities.find((a) => a.id === task.activity_id) : undefined;
    const start = act?.start_day ?? def.start_day;
    const end = act?.end_day ?? def.end_day;
    return {
      key,
      phase: def.phase,
      title: task?.title ?? def.title,
      what: act?.what_to_expect ?? def.what_to_expect,
      ai: aiLine(key),
      timing: timingLabel(start, end),
      start_day: start,
      end_day: end,
      start_date: task?.start_date ?? null,
      due_date: task?.due_date ?? null,
      columns: columnsOf(start, end),
      task_id: task?.id ?? null,
      status: statusChip(task, today),
    };
  });
}

/** "You are here": the joiner's journey day and its column (before Day 1 → the first column). */
export function youAreHere(joiner: Employee, today: string): { day: number; column: ColumnId; label: string } | null {
  if (!joiner.joining_date) return null;
  const day = journeyDay(joiner.joining_date, today);
  const label = day < 1 ? `${1 - day} day${1 - day === 1 ? "" : "s"} to Day 1` : day > 90 ? `Day ${day} — past Day 90` : `Day ${day}`;
  return { day, column: columnForDay(day), label };
}

/** "By Day 90, you will…": each outcome and the activities that build it. */
export const BY_DAY_90: { id: string; label: string; detail: string; keys: ActivityKey[] }[] = [
  { id: "business", label: "Know the business", detail: "How AceVector works, its policies and its leaders", keys: ["business_orientation", "posh_pii", "functional_overview", "cohort_ceo"] },
  { id: "people", label: "Know your people", detail: "Your manager, buddy, team and who to ask", keys: ["mgr_buddy_calls", "buddy_lunch", "support_directory", "skip_level"] },
  { id: "role", label: "Own your role", detail: "Your tools, goals and the work itself", keys: ["job_training", "kra", "role_shadowing", "go_live"] },
  { id: "impact", label: "Be ready to make an impact", detail: "Clear goals, independence and a review of what's next", keys: ["success_measures", "survey30", "milestone90", "survey90"] },
];

/** Progress per outcome: (completed + ½ in progress) ÷ the joiner's tasks for those activities (Not needed left out). */
export function byDay90(joiner: Employee, tasks: Task[]): { id: string; label: string; detail: string; pct: number; done: number; total: number; titles: string[] }[] {
  return BY_DAY_90.map((o) => {
    const feeding = o.keys.map((k) => tasks.find((t) => t.id === `${joiner.id}__${k}`)).filter((t): t is Task => !!t && t.status !== "not_needed");
    const earned = feeding.reduce((s, t) => s + (t.status === "completed" ? 1 : t.status === "in_progress" || t.status === "awaiting_verification" ? RULES.IN_PROGRESS_CREDIT : 0), 0);
    return { id: o.id, label: o.label, detail: o.detail, pct: feeding.length ? Math.round((earned / feeding.length) * 100) : 0, done: feeding.filter((t) => t.status === "completed").length, total: feeding.length, titles: feeding.map((t) => t.title) };
  });
}
