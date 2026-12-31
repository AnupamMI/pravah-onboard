// The joiner's Home: the ONE next step, picked by rules from the same urgency logic as "This week" (src/lib/rules.ts):
// overdue first (mandatory first, then the longest overdue), then what's open now (started first, then the soonest
// due), then the next thing that opens. Waiting-for-confirmation items are someone else's move, so they're skipped.
// Rules decide; the line under it says why, in plain words.
import { diffDays, formatDate } from "./dates";
import { byUrgency, daysOverdue, isOverdue } from "./rules";
import type { Task } from "./types";

export interface NextObjective {
  task: Task;
  kind: "overdue" | "open" | "upcoming";
  why: string;
  due: string;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function pickNextObjective(tasks: Task[], today: string): NextObjective | null {
  const live = tasks.filter((t) => t.status !== "completed" && t.status !== "not_needed" && t.status !== "awaiting_verification");
  const overdue = live.filter((t) => isOverdue(t, today)).sort(byUrgency(today));
  if (overdue.length) {
    const t = overdue[0];
    const late = plural(daysOverdue(t, today), "day");
    const others = overdue.length - 1;
    const why = `${t.mandatory ? "Mandatory and" : "It's"} ${late} overdue${others ? ` — the most urgent of your ${overdue.length} overdue tasks` : ""}.`;
    return { task: t, kind: "overdue", why, due: t.due_date };
  }
  const open = live
    .filter((t) => t.start_date <= today)
    .sort((a, b) => Number(b.status === "in_progress") - Number(a.status === "in_progress") || a.due_date.localeCompare(b.due_date) || Number(b.mandatory) - Number(a.mandatory));
  if (open.length) {
    const t = open[0];
    const left = diffDays(today, t.due_date);
    const when = left === 0 ? "due today" : `due in ${plural(left, "day")}`;
    const why = t.status === "in_progress" ? `You've started it, and it's ${when}.` : `Nothing is overdue; this is open now and ${when}${t.mandatory ? " (mandatory)" : ""}.`;
    return { task: t, kind: "open", why, due: t.due_date };
  }
  const next = [...live].sort((a, b) => a.start_date.localeCompare(b.start_date) || a.due_date.localeCompare(b.due_date))[0];
  if (!next) return null;
  return { task: next, kind: "upcoming", why: `You're all caught up; this is next on your plan and opens on ${formatDate(next.start_date)}.`, due: next.due_date };
}

/** Days left until Day 90 (0 once it's reached). */
export const daysToDay90 = (day: number) => Math.max(0, 90 - day);
