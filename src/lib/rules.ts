// RULES decide every number on screen. The LLM never computes progress, overdue or health — it only explains.
// Every threshold lives here so a live change is a one-line edit.
import { addDays, diffDays } from "./dates";
import type { Phase, Task } from "./types";

export const RULES = {
  /** In-progress work counts as half done. */
  IN_PROGRESS_CREDIT: 0.5,
  /** Overdue compliance tasks older than this escalate to HR (Nudge agent). */
  COMPLIANCE_ESCALATION_DAYS: 3,
  /** Pre-joining readiness check runs this many days before Day 0. */
  PREJOIN_CHECK_DAYS: 3,
} as const;

/** Completed = 1; in progress and awaiting verification = ½ (done by the joiner, not yet evidenced). */
const credit = (t: Task) => (t.status === "completed" ? 1 : t.status === "in_progress" || t.status === "awaiting_verification" ? RULES.IN_PROGRESS_CREDIT : 0);

/** Exit flow: tasks closed as "Not needed" and the exit plan's own tasks are not onboarding work — they never count
 *  towards progress, expected progress or overdue (src/lib/exits.ts). */
const countsForOnboarding = (t: Task) => t.status !== "not_needed" && t.origin !== "exit";

/** Journey progress 0–100: (completed + ½ · in-progress / awaiting verification) / all tasks, rounded. */
export function progress(all: Task[]): number {
  const tasks = all.filter(countsForOnboarding);
  if (tasks.length === 0) return 0;
  const earned = tasks.reduce((sum, t) => sum + credit(t), 0);
  return Math.round((earned / tasks.length) * 100);
}

/** Open and past its due date. Awaiting verification isn't overdue: the joiner did their part, the counterpart confirms. */
export function isOverdue(task: Task, today: string): boolean {
  return task.status !== "not_needed" && task.status !== "completed" && task.status !== "awaiting_verification" && task.due_date < today;
}

export function daysOverdue(task: Task, today: string): number {
  return isOverdue(task, today) ? diffDays(task.due_date, today) : 0;
}

/** Overdue ONBOARDING work (exit-plan tasks are tracked on the exit checklist instead). */
export function overdueTasks(tasks: Task[], today: string): Task[] {
  return tasks.filter((t) => countsForOnboarding(t) && isOverdue(t, today)).sort((a, b) => a.due_date.localeCompare(b.due_date));
}

/** Share of tasks that should be done by today (due on or before today). */
export function expectedProgress(all: Task[], today: string): number {
  const tasks = all.filter(countsForOnboarding);
  if (tasks.length === 0) return 0;
  return Math.round((tasks.filter((t) => t.due_date <= today).length / tasks.length) * 100);
}

export function phaseProgress(tasks: Task[]): Record<Phase, { done: number; total: number; pct: number }> {
  const out = {} as Record<Phase, { done: number; total: number; pct: number }>;
  for (const phase of ["pre", "onboarding", "post"] as Phase[]) {
    const list = tasks.filter((t) => t.phase === phase && countsForOnboarding(t));
    out[phase] = { done: list.filter((t) => t.status === "completed").length, total: list.length, pct: progress(list) };
  }
  return out;
}

const OUTCOMES = [
  { tag: "business", label: "Know the business" },
  { tag: "people", label: "Know your people" },
  { tag: "role", label: "Own your role" },
  { tag: "impact", label: "Ready to make an impact" },
] as const;

/** The four "By Day 90" rings, each fed by the activities tagged with that outcome. */
export function outcomeProgress(tasks: Task[]) {
  return OUTCOMES.map((o) => ({ ...o, pct: progress(tasks.filter((t) => t.tags.includes(o.tag))) }));
}

/** Tasks active in the 7-day window starting today, overdue and still open, or waiting for someone to verify. */
export function thisWeek(tasks: Task[], today: string): Task[] {
  return tasks
    .filter((t) => {
      const startsIn = diffDays(today, t.start_date);
      const dueIn = diffDays(today, t.due_date);
      const activeThisWeek = startsIn <= 6 && dueIn >= 0;
      return activeThisWeek || isOverdue(t, today) || t.status === "awaiting_verification";
    })
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
}

/** "Due this week": open tasks that are NOT overdue yet and fall due within the next 7 days (today included). */
export function dueSoon(tasks: Task[], today: string, days = 7): Task[] {
  return tasks.filter((t) => {
    if (t.status === "completed" || t.status === "not_needed" || isOverdue(t, today)) return false;
    const dueIn = diffDays(today, t.due_date);
    return dueIn >= 0 && dueIn <= days;
  });
}

export const SURVEY_ACTIVITY = { day30_survey: "survey30", day90_survey: "survey90" } as const;

/** A survey form is open once its task's window has started (Day 31 / Day 91) and it isn't submitted yet. */
export function surveyOpen(kind: keyof typeof SURVEY_ACTIVITY, tasks: Task[], today: string): boolean {
  const t = tasks.find((x) => x.id.endsWith(`__${SURVEY_ACTIVITY[kind]}`));
  return !!t && t.start_date <= today && t.status !== "completed";
}

/** The Day-30 survey can be answered again once it's submitted (a joiner past Day 30 whose month changed): the
 *  latest answer counts everywhere (health, the adaptive journey, the expectation check); earlier ones stay in the
 *  feedback history. Only the Day-30 survey — the Day-90 one closes the journey. */
export function surveyResubmittable(kind: keyof typeof SURVEY_ACTIVITY, tasks: Task[], today: string): boolean {
  if (kind !== "day30_survey") return false;
  const t = tasks.find((x) => x.id.endsWith(`__${SURVEY_ACTIVITY[kind]}`));
  return !!t && t.start_date <= today && t.status === "completed";
}

/** Open-overdue count on each of the last `days` days (task counts as open until its completed_at). */
export function overdueTrend(tasks: Task[], today: string, days = 14): { date: string; overdue: number }[] {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = addDays(today, -i);
    const n = tasks.filter((t) => countsForOnboarding(t) && t.due_date < d && (!t.completed_at || t.completed_at.slice(0, 10) > d)).length;
    out.push({ date: d, overdue: n });
  }
  return out;
}

/** Most urgent first: overdue (mandatory first, then most days late), then by due date. Completed last. */
export function byUrgency(today: string) {
  const rank = (t: Task) => (t.status === "completed" || t.status === "not_needed" ? 2 : isOverdue(t, today) ? 0 : 1);
  return (a: Task, b: Task) =>
    rank(a) - rank(b) ||
    (rank(a) === 0 ? Number(b.mandatory) - Number(a.mandatory) || daysOverdue(b, today) - daysOverdue(a, today) : 0) ||
    a.due_date.localeCompare(b.due_date);
}
