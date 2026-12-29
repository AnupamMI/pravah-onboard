// View models shared by the three dashboards. Pure: snapshot in, plain numbers out.
import { journeyDay } from "./dates";
import { exitOf, exitState } from "./exits";
import { computeHealth } from "./health";
import { expectedProgress, overdueTasks, phaseProgress, progress } from "./rules";
import type { Employee, Phase, Snapshot, Task } from "./types";

export const PHASE_LABEL: Record<Phase, string> = { pre: "Pre-joining", onboarding: "Onboarding (Day 1–30)", post: "Post-onboarding (Day 30–90)" };
export const OWNER_LABEL = { joiner: "You", manager: "Manager", buddy: "Buddy", hr: "HR", it: "IT" } as const;

export function currentPhase(day: number): Phase | "done" {
  if (day < 1) return "pre";
  if (day <= 30) return "onboarding";
  if (day <= 95) return "post";
  return "done";
}

// One summary per joiner per snapshot: dashboards ask for the same joiner many times while rendering, and health is
// the costly part. Snapshots are replaced, never changed in place, so the snapshot object is the cache key.
const summaries = new WeakMap<Snapshot, Map<Employee, JoinerSummary>>();

export function joinerSummary(snap: Snapshot, joiner: Employee): JoinerSummary {
  let bySnap = summaries.get(snap);
  if (!bySnap) summaries.set(snap, (bySnap = new Map()));
  let s = bySnap.get(joiner);
  if (!s) bySnap.set(joiner, (s = buildSummary(snap, joiner)));
  return s;
}

function buildSummary(snap: Snapshot, joiner: Employee) {
  const tasks = snap.tasks.filter((t) => t.employee_id === joiner.id);
  const day = joiner.joining_date ? journeyDay(joiner.joining_date, snap.today) : 0;
  const byId = (id: string | null) => snap.employees.find((e) => e.id === id) ?? null;
  const overdue = overdueTasks(tasks, snap.today);
  const nextMilestone = tasks
    .filter((t) => t.tags.includes("milestone") && t.status !== "completed")
    .sort((a, b) => a.due_date.localeCompare(b.due_date))[0] ?? null;
  const exit = exitOf(snap, joiner.id);
  return {
    joiner,
    /** Exit flow: null = active. Leavers are left out of averages and overdue counts (src/lib/exits.ts). */
    exit,
    exitState: exit ? exitState(exit, snap.today) : null,
    tasks,
    day,
    phase: currentPhase(day),
    progress: progress(tasks),
    expected: expectedProgress(tasks, snap.today),
    phases: phaseProgress(tasks),
    overdue,
    overdueMandatory: overdue.filter((t) => t.mandatory),
    nextMilestone,
    manager: byId(joiner.manager_id),
    buddy: byId(joiner.buddy_id),
    feedback: snap.feedback.filter((f) => f.employee_id === joiner.id),
    health: computeHealth(joiner, tasks, snap.feedback, snap.today, snap.quiz_attempts, snap.pulses),
  };
}
export type JoinerSummary = ReturnType<typeof buildSummary>;

export function joinersOf(snap: Snapshot, filter: (e: Employee) => boolean = () => true) {
  return snap.employees.filter((e) => e.role === "joiner" && filter(e)).map((j) => joinerSummary(snap, j));
}

export function ownerName(snap: Snapshot, t: Task): string {
  if (t.owner_role === "it") return "IT Helpdesk";
  return snap.employees.find((e) => e.id === t.owner_id)?.name ?? OWNER_LABEL[t.owner_role];
}
