// RULES decide every number on screen. The LLM never computes progress, overdue or health — it only explains.
// Every threshold lives here so a live change is a one-line edit.
import { diffDays } from "./dates";
import type { Phase, Task } from "./types";

export const RULES = {
  /** In-progress work counts as half done. */
  IN_PROGRESS_CREDIT: 0.5,
  /** Overdue compliance tasks older than this escalate to HR (Nudge agent). */
  COMPLIANCE_ESCALATION_DAYS: 3,
  /** A manager note is expected by this journey day. */
  MANAGER_FEEDBACK_DUE_DAY: 21,
  /** "Upcoming milestone without prep" looks this many days ahead. */
  MILESTONE_LOOKAHEAD_DAYS: 7,
  /** Pre-joining readiness check runs this many days before Day 0. */
  PREJOIN_CHECK_DAYS: 3,
} as const;

const credit = (t: Task) => (t.status === "completed" ? 1 : t.status === "in_progress" ? RULES.IN_PROGRESS_CREDIT : 0);

/** Journey progress 0–100: (completed + ½ · in-progress) / all tasks, rounded. */
export function progress(tasks: Task[]): number {
  if (tasks.length === 0) return 0;
  const earned = tasks.reduce((sum, t) => sum + credit(t), 0);
  return Math.round((earned / tasks.length) * 100);
}

export function isOverdue(task: Task, today: string): boolean {
  return task.status !== "completed" && task.due_date < today;
}

export function daysOverdue(task: Task, today: string): number {
  return isOverdue(task, today) ? diffDays(task.due_date, today) : 0;
}

export function overdueTasks(tasks: Task[], today: string): Task[] {
  return tasks.filter((t) => isOverdue(t, today)).sort((a, b) => a.due_date.localeCompare(b.due_date));
}

/** Share of tasks that should be done by today (due on or before today). */
export function expectedProgress(tasks: Task[], today: string): number {
  if (tasks.length === 0) return 0;
  return Math.round((tasks.filter((t) => t.due_date <= today).length / tasks.length) * 100);
}

export function phaseProgress(tasks: Task[]): Record<Phase, { done: number; total: number; pct: number }> {
  const out = {} as Record<Phase, { done: number; total: number; pct: number }>;
  for (const phase of ["pre", "onboarding", "post"] as Phase[]) {
    const list = tasks.filter((t) => t.phase === phase);
    out[phase] = { done: list.filter((t) => t.status === "completed").length, total: list.length, pct: progress(list) };
  }
  return out;
}

export const OUTCOMES = [
  { tag: "business", label: "Know the business" },
  { tag: "people", label: "Know your people" },
  { tag: "role", label: "Own your role" },
  { tag: "impact", label: "Ready to make an impact" },
] as const;

/** The four "By Day 90" rings, each fed by the activities tagged with that outcome. */
export function outcomeProgress(tasks: Task[]) {
  return OUTCOMES.map((o) => ({ ...o, pct: progress(tasks.filter((t) => t.tags.includes(o.tag))) }));
}

/** Tasks active in the 7-day window starting today (or overdue and still open). */
export function thisWeek(tasks: Task[], today: string): Task[] {
  return tasks
    .filter((t) => {
      const startsIn = diffDays(today, t.start_date);
      const dueIn = diffDays(today, t.due_date);
      const activeThisWeek = startsIn <= 6 && dueIn >= 0;
      return activeThisWeek || isOverdue(t, today);
    })
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
}

export const SURVEY_ACTIVITY = { day30_survey: "survey30", day90_survey: "survey90" } as const;

/** A survey form is open once its task's window has started (Day 31 / Day 91) and it isn't submitted yet. */
export function surveyOpen(kind: keyof typeof SURVEY_ACTIVITY, tasks: Task[], today: string): boolean {
  const t = tasks.find((x) => x.id.endsWith(`__${SURVEY_ACTIVITY[kind]}`));
  return !!t && t.start_date <= today && t.status !== "completed";
}
