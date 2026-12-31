// Who may do what. Pure and unit-tested; every server route calls these before writing.
// Note: identity comes from the demo role switcher (no real login) — see README "Built vs Simulated".
import type { Employee, FeedbackKind, Task } from "./types";

export function isManagerOf(actor: Employee, joiner: Employee): boolean {
  return actor.role === "manager" && joiner.manager_id === actor.id;
}

export function isBuddyOf(actor: Employee, joiner: Employee): boolean {
  return joiner.buddy_id === actor.id;
}

/** Joiners whose data this person may see. */
export function visibleJoiners(actor: Employee, employees: Employee[]): Employee[] {
  const joiners = employees.filter((e) => e.role === "joiner");
  if (actor.role === "hr") return joiners;
  if (actor.role === "manager") return joiners.filter((j) => j.manager_id === actor.id);
  if (actor.role === "buddy") return joiners.filter((j) => j.buddy_id === actor.id);
  return joiners.filter((j) => j.id === actor.id);
}

export function canUpdateTask(actor: Employee, task: Task, joiner: Employee): boolean {
  if (task.employee_id !== joiner.id) return false;
  if (actor.role === "hr") return true;
  if (isManagerOf(actor, joiner)) return true; // a manager can update any task of their joiner
  if (isBuddyOf(actor, joiner)) return task.owner_id === actor.id;
  // Joiners update their own tasks, and act on evidence-based ones whoever owns them (take the knowledge check,
  // mark a meeting done for the buddy / manager to confirm). What each action does: src/lib/verification.ts.
  if (actor.id === joiner.id) return task.owner_role === "joiner" || (task.verify ?? "none") !== "none";
  return false;
}

export function canAddFeedback(actor: Employee, joiner: Employee, kind: FeedbackKind): boolean {
  switch (kind) {
    case "manager_note":
    case "success_measures":
      return isManagerOf(actor, joiner) || actor.role === "hr";
    case "buddy_note":
      return isBuddyOf(actor, joiner);
    case "day30_survey":
    case "day90_survey":
    case "day60_survey":
    case "week1_checkin":
    case "expectations":
      return actor.id === joiner.id;
  }
}

/** Agent proposals: managers decide those about their own joiners; HR decides all. Agents never decide. */
export function canDecideNudge(actor: Employee, joiner: Employee): boolean {
  return actor.role === "hr" || isManagerOf(actor, joiner);
}

/** Who may postpone a joiner's meeting (the Follow-up agent then drafts the reschedule for approval): HR, the joiner's
 *  manager, or the joiner's buddy for a meeting the buddy attends (e.g. the buddy lunch). */
export function canPostponeMeeting(actor: Employee, joiner: Employee, attendees: string[]): boolean {
  return actor.role === "hr" || isManagerOf(actor, joiner) || (actor.role === "buddy" && joiner.buddy_id === actor.id && attendees.includes(actor.id));
}

/** Who may mark a meeting done: the people who may postpone it, and anyone in it (the joiner too). */
export function canMarkMeetingDone(actor: Employee, joiner: Employee, attendees: string[]): boolean {
  return canPostponeMeeting(actor, joiner, attendees) || attendees.includes(actor.id);
}

/** Who may start an agent run (and over which joiners). */
/** Only HR switches Autopilot on or off (checked on the server). */
export function canSetAutopilot(actor: Employee): boolean {
  return actor.role === "hr";
}

export function canRunAgents(actor: Employee): boolean {
  return actor.role === "hr" || actor.role === "manager";
}
