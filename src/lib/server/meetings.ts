// Meetings: the two direct writes. Moving a meeting is never one of them — a postpone is only a REQUEST on the meeting;
// the Follow-up agent drafts the grouped reschedule (move + notices + plan task) and a person approves it
// (src/lib/server/approvals.ts). Each write is one atomic store call with its event (409 if the meeting changed).
import "server-only";
import { canMarkMeetingDone, canPostponeMeeting } from "@/lib/permissions";
import { MEETING_RULES, isActive, meetingName, meetingsAsOf, nextFreeSlot, slotAt, slotLabel, slotOf, slotProblem, withPending } from "@/lib/meetings";
import type { Employee, Meeting, Nudge } from "@/lib/types";
import { rescheduleReason } from "@/lib/agents/meetings";
import { ActionError, atomically, eventRow } from "./actions";
import { runAgents } from "./agents";
import { rewardMeeting } from "./learning";
import { getStore, type Store } from "./store";

const CHANGED = "This meeting was just changed by someone else — refreshed";

async function context(store: Store, actorId: string, meetingId: string) {
  const [employees, raw, [clock]] = await Promise.all([store.all<Employee>("employees"), store.all<Meeting>("meetings"), store.all<{ today: string }>("app_clock")]);
  const today = String(clock.today).slice(0, 10);
  const meetings = meetingsAsOf(raw.map((m) => ({ ...m, date: String(m.date).slice(0, 10) })), today);
  const actor = employees.find((e) => e.id === actorId);
  const meeting = meetings.find((m) => m.id === meetingId);
  if (!actor) throw new ActionError("Unknown person", 404);
  if (!meeting) throw new ActionError("Meeting not found", 404);
  const joiner = employees.find((e) => e.id === meeting.joiner_id);
  if (!joiner) throw new ActionError("Unknown joiner", 404);
  return { employees, meetings, actor, meeting, joiner, today };
}

/** Postpone = a request for a new time. Rules check it (weekday, hours, not past, nobody double-booked — counting
 *  other pending requests' new times); then the
 *  Follow-up agent runs for this joiner and puts ONE grouped reschedule proposal in the approval queue. */
export async function postponeMeeting(input: { actorId: string; meetingId: string; date: string; start: string; reason: string; source?: string }, store: Store = getStore()) {
  const { employees, meetings, actor, meeting, joiner, today } = await context(store, input.actorId, input.meetingId);
  if (!canPostponeMeeting(actor, joiner, meeting.attendee_ids)) throw new ActionError(`${actor.name} can't move ${joiner.name}'s meetings`, 403);
  if (!isActive(meeting)) throw new ActionError(`This meeting is ${meeting.status} — nothing to move`, 409);
  const reason = input.reason.trim().slice(0, MEETING_RULES.REASON_MAX);
  if (reason.length < 3) throw new ActionError("Add a short reason", 400);
  const slot = slotAt(meeting, input.date, input.start);
  // Other pending requests' new times count as taken: two requests can't aim at the same person's same slot.
  const booked = withPending(meetings, meeting.id);
  const problem = slotProblem(meeting, slot, booked, today, employees);
  if (problem) {
    const free = nextFreeSlot(meeting, booked, today, employees);
    throw new ActionError(`${problem}.${free ? ` The next free time for everyone: ${slotLabel(free)}.` : ""}`, 409);
  }
  const from = slotOf(meeting);
  const event = eventRow(
    { actor: actor.id, action: "meeting.postpone_requested", entity: "meeting", entity_id: meeting.id, before: { slot: from }, after: { employee_id: joiner.id, title: meeting.title, from, to: slot, reason }, source: input.source },
    today,
  );
  await atomically(() => store.writeMeeting({ id: meeting.id, expected: { ...from, status: meeting.status }, patch: { request: { slot, reason, by: actor.id, on: today } }, event }), CHANGED);
  // The Follow-up agent drafts the reschedule now, so the person sees it waiting for approval.
  let proposal: string | null = null;
  try {
    await runAgents({ trigger: "meeting_postponed", actorId: actor.id, joinerIds: [joiner.id], detail: meetingName(meeting, joiner), source: input.source }, store);
    proposal = (await store.all<Nudge>("nudges")).find((n) => n.status === "proposed" && n.employee_id === joiner.id && n.reason === rescheduleReason(meeting))?.id ?? null;
  } catch (e) {
    console.error("agent run after postpone", e); // the request is saved; the next run drafts it
  }
  return { meeting_id: meeting.id, requested: slot, proposal };
}

/** Mark a meeting done (on its day or after). */
export async function markMeetingDone(input: { actorId: string; meetingId: string; source?: string }, store: Store = getStore()) {
  const { actor, meeting, joiner, today } = await context(store, input.actorId, input.meetingId);
  if (!canMarkMeetingDone(actor, joiner, meeting.attendee_ids)) throw new ActionError(`${actor.name} can't update this meeting`, 403);
  if (!isActive(meeting)) throw new ActionError(`This meeting is already ${meeting.status}`, 409, true);
  if (meeting.date > today) throw new ActionError("You can mark it done on the day or after", 409);
  const from = slotOf(meeting);
  const event = eventRow({ actor: actor.id, action: "meeting.done", entity: "meeting", entity_id: meeting.id, before: { status: meeting.status }, after: { employee_id: joiner.id, title: meeting.title, status: "done" }, source: input.source }, today);
  await atomically(() => store.writeMeeting({ id: meeting.id, expected: { ...from, status: meeting.status }, patch: { status: "done", done_on: today, request: null }, event }), CHANGED);
  await rewardMeeting(store, meeting, today);
  return { meeting_id: meeting.id, status: "done" as const };
}
