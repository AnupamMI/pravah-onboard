// Exit follow-ups (Follow-up agent) and the exit learning loop (Analyst). Pure: snapshot in, proposals out.
// Nothing is sent or changed here — every follow-up is a proposal a person approves; cancellations and messages are
// SIMULATED. The Analyst's suggestions are about the onboarding process, addressed to HR, about no one in particular:
// no names, no prediction of who will leave, no individual risk score.
import type { Candidate } from "../agentRules";
import { formatDate } from "../dates";
import { EXIT_REASON_LABEL, exitState, LEARNING_DISCLAIMER, learningTemplate, learningThemes, type ExitSurveyRow } from "../exits";
import type { Employee, ExitRecord, Snapshot } from "../types";
import type { Line } from "./types";

const first = (e: Pick<Employee, "name">) => e.name.split(" ")[0];
const DEMO = "(Demo: nothing is really sent.)";

export function exitCandidates(snap: Snapshot, joiner: Employee, exit: ExitRecord): Candidate[] {
  const out: Candidate[] = [];
  const buddy = snap.employees.find((e) => e.id === joiner.buddy_id);
  const manager = snap.employees.find((e) => e.id === joiner.manager_id);
  const hr = snap.employees.find((e) => e.role === "hr");
  const closed = snap.tasks.filter((t) => t.employee_id === joiner.id && t.status === "not_needed").length;
  const leaving = exit.kind === "leaving";
  const when = leaving ? `leaving — last working day ${formatDate(exit.last_day!)}` : `not joining (was due ${formatDate(joiner.joining_date ?? "")})`;
  const trigger = `${leaving ? "Leaving" : "Not joining"} recorded on ${formatDate(exit.raised_on)} · reason: ${EXIT_REASON_LABEL[exit.reason]}`;
  const signals = [
    leaving
      ? { label: "Onboarding tasks closed as not needed", value: closed, unit: "tasks" }
      : { label: "Pre-joining tasks closed as not needed", value: closed, unit: "tasks" },
  ];
  const base = { employee_id: joiner.id, task_id: null, signals, trigger, proposed_changes: null } as const;

  if (!leaving) {
    out.push({
      ...base,
      agent: "nudge",
      kind: "reminder",
      reason: "exit:cancel_it",
      recipient_role: "it",
      recipient_id: null,
      recipient_name: "IT Helpdesk",
      summary: `Cancel ${first(joiner)}'s laptop and access requests`,
      facts: [`${joiner.name} (${joiner.designation}, ${joiner.department}) is not joining.`, `Joining date was ${formatDate(joiner.joining_date ?? "")}.`, "Cancel the laptop order and the system-access requests."],
      tone: "formal",
      template: `Please cancel the laptop order and system-access requests for ${joiner.name} (${joiner.designation}, ${joiner.department}), who was due to join on ${formatDate(joiner.joining_date ?? "")}. They will not be joining. ${DEMO}`,
    });
  }
  if (buddy) {
    out.push({
      ...base,
      agent: "nudge",
      kind: "reminder",
      reason: "exit:notify_buddy",
      recipient_role: "buddy",
      recipient_id: buddy.id,
      recipient_name: buddy.name,
      summary: `Tell ${first(buddy)} (buddy) that ${first(joiner)} is ${leaving ? "leaving" : "not joining"}`,
      facts: [`${first(joiner)} is ${when}.`, leaving ? "Buddy tasks for the rest of onboarding are closed." : "Buddy tasks for Day 1 are closed.", "Thank the buddy; no reason is shared."],
      tone: "direct",
      template: leaving
        ? `Hi ${first(buddy)}, a quick heads-up: ${first(joiner)} is leaving, with ${formatDate(exit.last_day!)} as the last working day. Your remaining buddy tasks are closed — thank you for the support so far. ${DEMO}`
        : `Hi ${first(buddy)}, a quick heads-up: ${first(joiner)} won't be joining after all, so your Day-1 buddy tasks are closed. Thank you for getting ready. ${DEMO}`,
    });
  }
  // The manager raised it themselves → they already know.
  if (manager && exit.raised_by !== manager.id) {
    out.push({
      ...base,
      agent: "nudge",
      kind: "reminder",
      reason: "exit:notify_manager",
      recipient_role: "manager",
      recipient_id: manager.id,
      recipient_name: manager.name,
      summary: `Tell ${first(manager)} (manager) that ${first(joiner)} is ${leaving ? "leaving" : "not joining"}`,
      facts: [`${first(joiner)} is ${when}.`, `Reason category: ${EXIT_REASON_LABEL[exit.reason]}.`, leaving ? "The manager owns the handover note." : "Pre-joining tasks are closed."],
      tone: "direct",
      template: leaving
        ? `Hi ${first(manager)}, ${first(joiner)} is leaving — last working day ${formatDate(exit.last_day!)}. The onboarding plan has switched to an exit plan; the handover note is yours. ${DEMO}`
        : `Hi ${first(manager)}, ${first(joiner)} won't be joining (reason: ${EXIT_REASON_LABEL[exit.reason].toLowerCase()}). Their pre-joining tasks are closed. ${DEMO}`,
    });
  }
  if ((snap.pods ?? []).some((m) => m.employee_id === joiner.id) && hr) {
    out.push({
      ...base,
      agent: "nudge",
      kind: "exit_action",
      reason: "exit:pod_seat",
      recipient_role: "hr",
      recipient_id: hr.id,
      recipient_name: hr.name,
      summary: `Release ${first(joiner)}'s pod seat`,
      facts: [`${first(joiner)} is ${when}.`, "Releasing the seat removes them from their onboarding pod so the next joiner from that week can take it."],
      tone: "formal",
      template: `Release ${joiner.name}'s seat in their onboarding pod, so a joiner from the same week can be added. The pod's shared milestones already leave ${first(joiner)} out.`,
    });
  }
  return out;
}

export function exitLine(joiner: Employee, exit: ExitRecord, mine: { state: string; summary: string }[], today: string): Line | null {
  const fresh = mine.filter((p) => p.state === "new" || p.state === "changed");
  if (!fresh.length) return null;
  const st = exitState(exit, today);
  const what = st === "not_joining" ? "isn't joining" : st === "left" ? "has left" : `is leaving (last day ${formatDate(exit.last_day!)})`;
  return { from: "nudge", to: "coordinator", text: `${first(joiner)} ${what} — drafted ${fresh.length} follow-up${fresh.length === 1 ? "" : "s"} for approval: ${fresh.map((p) => p.summary.toLowerCase()).join("; ")}.`, joiner_ids: [joiner.id] };
}

/** Analyst: one suggestion per theme across all exit surveys, to HR. */
export function learningCandidates(snap: Snapshot, surveys: ExitSurveyRow[]): Candidate[] {
  const hr = snap.employees.find((e) => e.role === "hr");
  if (!hr || !surveys.length) return [];
  return learningThemes(surveys).map((t) => ({
    agent: "insight",
    kind: "learning",
    employee_id: hr.id,
    task_id: null,
    reason: `exit_learning:${t.id}`,
    recipient_role: "hr",
    recipient_id: hr.id,
    recipient_name: hr.name,
    summary: `What we can fix for future joiners: ${t.title.toLowerCase()}`,
    signals: [
      { label: "Exit surveys pointing to it", value: t.surveys, unit: t.surveys === 1 ? "survey" : "surveys" },
      { label: `…where ${t.signalText}`, value: t.matched, unit: t.matched === 1 ? "survey" : "surveys" },
    ],
    trigger: `Anonymous exit surveys (${surveys.length}) compared with onboarding signals by rules`,
    facts: [`Theme: ${t.title}.`, `${t.surveys} of ${surveys.length} exit surveys point to it.`, t.matched ? `In ${t.matched} of those, ${t.signalText}.` : "No matching onboarding signal was found.", `Suggested fix: ${t.fix}`, LEARNING_DISCLAIMER],
    tone: "formal",
    template: learningTemplate(t),
    proposed_changes: null,
  }));
}

export function learningLine(surveys: ExitSurveyRow[], fresh: number): string {
  if (!surveys.length) return "";
  return ` Exit surveys: ${surveys.length} anonymous — ${fresh ? `${fresh} new suggestion${fresh === 1 ? "" : "s"} for future joiners` : "suggestions for future joiners unchanged"} (process only; no one named, nothing predicted).`;
}
