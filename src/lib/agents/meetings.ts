// Follow-up agent (the "nudge" agent): meeting reschedules. Pure — a snapshot in, proposals out.
//   A postpone request (manager, buddy or HR picked a new time)  → reschedule to that time
//   A missed meeting (its day passed, nobody marked it done)      → reschedule to the next free slot (rules)
// One grouped proposal per meeting: the move, a notice to every attendee and — if a plan task depends on the meeting —
// the task's new due date. Rules decide who / when / what; the LLM only words the notice body. A person approves it.
import { formatDate } from "../dates";
import { MEETING_KIND_LABEL, dayLabel, daysSince, isActive, isMissed, meetingName, nextFreeSlot, slotLabel, slotOf, withPending } from "../meetings";
import type { Candidate } from "../agentRules";
import type { Employee, Meeting, MeetingSlot, PlanChange, Snapshot } from "../types";

const first = (name: string) => name.split(" ")[0];

/** The proposal's idempotency reason: one open reschedule per meeting (a request and a missed meeting share it). */
export const rescheduleReason = (m: Pick<Meeting, "id">) => `reschedule:${m.id}`;

export function rescheduleCandidates(snap: Snapshot, joiner: Employee): Candidate[] {
  const meetings = snap.meetings ?? [];
  const out: Candidate[] = [];
  for (const m of meetings.filter((x) => x.joiner_id === joiner.id && isActive(x))) {
    const requested = m.request;
    const missed = isMissed(m, snap.today);
    if (!requested && !missed) continue;
    // A missed meeting's new time: the next slot free for everyone, other pending requests' times counted as taken.
    const to = requested ? requested.slot : nextFreeSlot(m, withPending(meetings, m.id), snap.today, snap.employees);
    if (!to) continue;
    out.push(candidateFor(snap, joiner, m, to, requested ? { reason: requested.reason, by: requested.by } : null));
  }
  return out;
}

function candidateFor(snap: Snapshot, joiner: Employee, m: Meeting, to: MeetingSlot, request: { reason: string; by: string } | null): Candidate {
  const people = snap.employees;
  const name = (id: string) => people.find((e) => e.id === id)?.name ?? id;
  const from = slotOf(m);
  const by = request ? people.find((e) => e.id === request.by) : undefined;
  const why = request ? `Postponed by ${by?.name ?? "a colleague"}${request.reason ? `: ${request.reason}` : ""}` : `Missed on ${dayLabel(m.date)} — nobody marked it done`;
  const changes: PlanChange[] = [{ op: "meeting", meeting_id: m.id, title: m.title, from, to, why, notify: m.attendee_ids, requested_by: request?.by ?? null }];
  // A plan task that depends on this meeting can't be due before it: move its due date to the new day.
  const task = m.task_id ? snap.tasks.find((t) => t.id === m.task_id) : undefined;
  if (task && task.status !== "completed" && task.status !== "not_needed" && task.due_date < to.date) {
    changes.push({ op: "reschedule", task_id: task.id, title: task.title, from: { start_date: task.start_date, due_date: task.due_date }, to: { start_date: task.start_date, due_date: to.date }, why: `It depends on “${m.title}”, now on ${formatDate(to.date)}` });
  }
  const approver = rescheduleApprover(joiner, request?.by ?? null, people);
  const n = m.attendee_ids.length;
  const label = meetingName(m, joiner);
  return {
    agent: "nudge",
    kind: "reschedule",
    employee_id: joiner.id,
    task_id: null,
    reason: rescheduleReason(m),
    recipient_role: approver?.role === "hr" ? "hr" : "manager",
    recipient_id: approver?.id ?? null,
    recipient_name: approver?.name ?? "HR",
    summary: `Reschedule: ${label} → ${dayLabel(to.date)}, ${n} notice${n === 1 ? "" : "s"}`,
    signals: [
      ...(request ? [] : [{ label: "Days since it was due", value: daysSince(m, snap.today), unit: "days" }]),
      { label: "Attendees to notify", value: n, unit: n === 1 ? "person" : "people" },
      ...(changes.length > 1 ? [{ label: "Plan task moved", value: 1, unit: "task" }] : []),
    ],
    trigger: request ? "Meeting postponed" : "Missed meeting",
    facts: [
      `Meeting: ${m.title} (${MEETING_KIND_LABEL[m.kind]}) for ${joiner.name}`,
      `Was: ${slotLabel(from)}`,
      `Now: ${slotLabel(to)}`,
      `Where: ${m.location}`,
      `Attendees: ${m.attendee_ids.map(name).join(", ")}`,
      request ? `Reason given: ${request.reason || "none"}` : `It was missed on ${dayLabel(m.date)}`,
    ],
    tone: "direct",
    template: noticeTemplate(m, from, to, request?.reason ?? null, !request),
    proposed_changes: changes,
    boardLine: request
      ? `${first(by?.name ?? "Someone")} postponed ${meetingName(m, joiner)} — drafted ${n} notice${n === 1 ? "" : "s"} for ${slotLabel(to)}, waiting for approval`
      : `${meetingName(m, joiner)} was missed on ${dayLabel(m.date)} — proposing ${slotLabel(to)} with ${n} notice${n === 1 ? "" : "s"}`,
  };
}

/** Who approves a reschedule — never the person who asked for it: the joiner's manager, unless the manager asked
 *  (then HR); if HR asked, the manager (or another HR person). A missed meeting or a buddy's request: the manager. */
export function rescheduleApprover(joiner: Employee, requestedBy: string | null, people: Employee[]): Employee | undefined {
  const manager = people.find((e) => e.id === joiner.manager_id && e.id !== requestedBy);
  const hr = people.find((e) => e.role === "hr" && e.id !== requestedBy);
  const asker = requestedBy ? people.find((e) => e.id === requestedBy) : undefined;
  if (asker && asker.id === joiner.manager_id) return hr;
  return manager ?? hr;
}

/** The notice body when the LLM is off (the greeting and the facts block are added per attendee on approval). */
export function noticeTemplate(m: Pick<Meeting, "title" | "location">, from: MeetingSlot, to: MeetingSlot, reason: string | null, missed: boolean): string {
  const why = missed ? " It didn't take place as planned, so we've found a new time that works for everyone." : reason ? ` Reason: ${reason}.` : "";
  return `“${m.title}” is moving from ${slotLabel(from)} to ${slotLabel(to)}.${why} The place stays the same (${m.location}). Please update your calendar, and reply if the new time doesn't work for you.`;
}

/** One notice per attendee on approval: greeting + the approved body + the facts (always from the rules, never the LLM). */
export function noticeFor(person: Employee, body: string, m: Pick<Meeting, "title" | "location" | "link">, from: MeetingSlot, to: MeetingSlot): { subject: string; text: string } {
  return {
    subject: `Moved: ${m.title} → ${dayLabel(to.date)}, ${to.start}`,
    text: `Hi ${first(person.name)},\n\n${body.trim()}\n\nMeeting: ${m.title}\nWas: ${slotLabel(from)}\nNow: ${slotLabel(to)}\nWhere: ${m.location}${m.link ? ` (${m.link})` : ""}\n\n— Pravah Onboard (demo — not really sent)`,
  };
}
