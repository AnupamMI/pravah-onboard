// Decisions on agent proposals. This is the ONLY path from "proposed" to "sent"/"approved" — for a person's click and
// for Autopilot (src/lib/autopilot.ts), which calls approveNudge with { autopilot: true }: same checks, same single
// transaction, same events, actor "agent:autopilot", plus one "nudge.auto_approved" event; low-risk kinds only.
// Approve: reminder/escalation → status "sent" (SIMULATED — nothing leaves the app); plan change → tasks are
// changed (origin = agent_plan_change) and status "approved". Dismiss → "dismissed" with an optional reason.
// Each decision is ONE atomic store write (one Postgres transaction): nudge + task changes + every event, and only if
// the proposal is still "proposed" and each moved task is unchanged since it was read — otherwise nothing (409).
import "server-only";
import { AUTOPILOT_ACTOR, AUTOPILOT_NAME, autopilotClass } from "@/lib/autopilot";
import { canDecideNudge } from "@/lib/permissions";
import { applyPlanChanges } from "@/lib/planChange";
import { tasksAsOf } from "@/lib/timeline";
import { meetingChange } from "@/lib/agents/plain";
import { noticeFor, rescheduleApprover } from "@/lib/agents/meetings";
import { meetingsAsOf, nextFreeSlot, slotLabel, slotProblem, withPending } from "@/lib/meetings";
import type { Employee, Meeting, Nudge, Task } from "@/lib/types";
import { ActionError, afterTaskChange, atomically, eventRow } from "./actions";
import type { RejectReason } from "@/lib/learning";
import { rewardDecision } from "./learning";
import { getStore, StoreConflict, type EventRow, type Store } from "./store";

const DECIDED = "This proposal was just decided by someone else — refreshed";

/** Autopilot acts as this (never an employee, so no person's permissions); it may approve low-risk kinds only. */
const AUTOPILOT: Employee = { id: AUTOPILOT_ACTOR, name: AUTOPILOT_NAME, role: "hr" } as Employee;

async function context(store: Store, actorId: string, nudgeId: string, opts: { autopilot?: boolean; expected?: Nudge["status"] } = {}) {
  const [employees, nudges, [clock]] = await Promise.all([store.all<Employee>("employees"), store.all<Nudge>("nudges"), store.all<{ today: string }>("app_clock")]);
  const actor = opts.autopilot ? AUTOPILOT : employees.find((e) => e.id === actorId);
  const nudge = nudges.find((n) => n.id === nudgeId);
  if (!actor) throw new ActionError("Unknown person", 404);
  const today = String(clock.today).slice(0, 10);
  // Time travel: a proposal made (or decided) after the simulated date hasn't happened yet.
  if (!nudge || (nudge.created_on && nudge.created_on > today) || (nudge.decided_on && nudge.decided_on > today)) throw new ActionError("Proposal not found", 404);
  const joiner = employees.find((e) => e.id === nudge.employee_id);
  if (!joiner) throw new ActionError("Unknown joiner", 404);
  if (opts.autopilot ? !autopilotClass(nudge).auto : !canDecideNudge(actor, joiner)) throw new ActionError(`${actor.name} can't decide proposals for ${joiner.name}`, 403);
  if (opts.expected && nudge.status !== opts.expected) throw new ActionError("This was already changed — refreshed", 409, true);
  if (!opts.expected && nudge.status !== "proposed") throw new ActionError(`This proposal was already ${nudge.status === "sent" ? "sent" : nudge.status} — refreshed`, 409, true);
  return { actor, nudge, joiner, today };
}

export async function approveNudge(input: { actorId: string; nudgeId: string; text?: string; source?: string }, store: Store = getStore(), opts: { autopilot?: boolean } = {}) {
  const { actor, nudge, joiner, today } = await context(store, input.actorId, input.nudgeId, { autopilot: opts.autopilot });
  // Autopilot never edits a draft: it approves the text as the agents wrote it (or as a person last edited it).
  if (opts.autopilot) input = { ...input, text: undefined };
  if (nudge.kind === "reschedule") {
    // No self-approval: whoever asked for the new time can't also approve it.
    const asked = meetingChange(nudge)?.requested_by;
    if (asked && asked === actor.id) {
      const who = rescheduleApprover(joiner, asked, await store.all<Employee>("employees"));
      throw new ActionError(`You asked for this change, so it needs approval from ${who ? (who.role === "hr" ? "HR" : who.name) : "someone else"}`, 403);
    }
  }
  const edited = input.text !== undefined && input.text.trim() !== nudge.draft_text.trim();
  const now = new Date().toISOString();
  let applied: { added: string[]; moved: string[] } | null = null;
  const taskInserts: Record<string, unknown>[] = [];
  const taskUpdates: { id: string; expected: string; patch: Record<string, unknown> }[] = [];
  const events: EventRow[] = [];

  if (nudge.kind === "plan_change" || nudge.kind === "reschedule") {
    const raw = await store.all<Task>("tasks");
    const stored = new Map(raw.map((t) => [t.id, t]));
    const tasks = tasksAsOf(raw, today).filter((t) => t.employee_id === joiner.id);
    const plan = applyPlanChanges(nudge.proposed_changes ?? [], tasks, actor.id, today);
    taskInserts.push(...(plan.inserts as unknown as Record<string, unknown>[]));
    taskUpdates.push(...plan.updates.map((u) => ({ id: u.id, expected: stored.get(u.id)!.status, patch: u.patch as Record<string, unknown> })));
    applied = { added: plan.inserts.map((t) => t.id), moved: plan.updates.map((u) => u.id) };
    for (const t of plan.inserts) events.push(eventRow({ actor: actor.id, action: "task.added_by_plan_change", entity: "task", entity_id: t.id, after: { title: t.title, due_date: t.due_date, nudge_id: nudge.id }, source: input.source }, today));
    for (const u of plan.updates) events.push(eventRow({ actor: actor.id, action: "task.rescheduled_by_plan_change", entity: "task", entity_id: u.id, before: u.before, after: { ...u.patch, nudge_id: nudge.id }, source: input.source }, today));
  }

  if (nudge.kind === "reschedule") {
    // Move the meeting (only if it's still where the proposal found it) and send one notice per attendee —
    // simulated, logged as events. Who / when / what come from the proposal's rules; the body is the approved draft.
    const change = meetingChange(nudge);
    const current = meetingsAsOf((await store.all<Meeting>("meetings")).map((m) => ({ ...m, date: String(m.date).slice(0, 10) })), today);
    const meeting = change ? current.find((m) => m.id === change.meeting_id) : undefined;
    if (!change || !meeting) throw new ActionError("This meeting no longer exists — refreshed", 409, true);
    const employees = await store.all<Employee>("employees");
    // The new time must still be free NOW (another reschedule may have taken it since this was drafted, or a missed
    // meeting's proposed day may have passed). The store checks the clash again inside the transaction.
    const notFree = () => {
      const free = nextFreeSlot(meeting, withPending(current, meeting.id), today, employees);
      return new ActionError(`That time is no longer free — next free: ${free ? slotLabel(free) : "none in the next two weeks"}`, 409, true);
    };
    if (slotProblem(meeting, change.to, current, today, employees)) throw notFree();
    const body = edited ? input.text!.trim() : nudge.draft_text;
    const notices = change.notify.flatMap((id) => {
      const person = employees.find((e) => e.id === id);
      if (!person) return [];
      const n = noticeFor(person, body, meeting, change.from, change.to);
      return [eventRow({ actor: actor.id, action: "meeting.notice_sent_simulated", entity: "meeting", entity_id: meeting.id, after: { employee_id: joiner.id, to: person.id, to_name: person.name, subject: n.subject, text: n.text, simulated: true, nudge_id: nudge.id }, source: input.source }, today)];
    });
    events.push(
      eventRow({ actor: actor.id, action: "meeting.rescheduled", entity: "meeting", entity_id: meeting.id, before: { slot: change.from }, after: { employee_id: joiner.id, title: meeting.title, from: change.from, to: change.to, why: change.why, notices: notices.length, nudge_id: nudge.id, simulated: true }, source: input.source }, today),
      ...notices,
    );
    const patch = { status: "sent", decided_by: actor.id, decided_at: now, decided_on: today, updated_at: now, ...(edited ? { draft_text: input.text!.trim(), draft_source: "edited" } : {}) };
    events.push(eventRow({ actor: actor.id, action: "nudge.sent_simulated", entity: "nudge", entity_id: nudge.id, before: { status: "proposed" }, after: { status: "sent", kind: nudge.kind, employee_id: joiner.id, recipient: "attendees", edited, applied, simulated: true }, source: input.source }, today));
    await atomically(
      () =>
        store
          .decideReschedule({
          nudgeId: nudge.id,
          expected: "proposed",
          patch,
          taskUpdates,
          events,
          meeting: {
            id: meeting.id,
            expected: change.from,
            patch: { date: change.to.date, start_time: change.to.start, end_time: change.to.end, status: "postponed", prev_slot: change.from, reschedule_reason: change.why.slice(0, 200), rescheduled_on: today, request: null, done_on: null },
          },
          })
          .catch((e) => {
            if (e instanceof StoreConflict && /slot no longer free/.test(e.message)) throw notFree();
            throw e;
          }),
      DECIDED,
    );
    if (taskUpdates.length) await afterTaskChange(store, today);
    return { id: nudge.id, status: "sent", applied, employee_id: joiner.id, notices: notices.length };
  }

  // exit_action (release the pod seat) and learning (accepted as an action item for HR) change state, not messages.
  const status = nudge.kind === "plan_change" || nudge.kind === "exit_action" || nudge.kind === "learning" ? "approved" : "sent";
  const podRelease = nudge.kind === "exit_action" && nudge.reason === "exit:pod_seat" ? joiner.id : null;
  const patch = {
    status,
    decided_by: actor.id,
    decided_at: now,
    decided_on: today,
    updated_at: now,
    ...(edited ? { draft_text: input.text!.trim(), draft_source: "edited" } : {}),
  };
  events.push(
    eventRow(
      {
        actor: actor.id,
        action: status === "sent" ? "nudge.sent_simulated" : nudge.kind === "plan_change" ? "nudge.plan_change_approved" : nudge.kind === "learning" ? "nudge.learning_accepted" : "nudge.exit_action_approved",
        entity: "nudge",
        entity_id: nudge.id,
        before: { status: "proposed" },
        after: { status, kind: nudge.kind, employee_id: joiner.id, recipient: nudge.recipient_id ?? nudge.recipient_role, edited, applied, simulated: status === "sent", ...(podRelease ? { pod_released: true } : {}) },
        source: input.source,
      },
      today,
    ),
  );
  if (opts.autopilot) events.push(eventRow({ actor: actor.id, action: "nudge.auto_approved", entity: "nudge", entity_id: nudge.id, before: { status: "proposed" }, after: { status, kind: nudge.kind, employee_id: joiner.id, recipient: nudge.recipient_id ?? nudge.recipient_role, rule: autopilotClass(nudge).rule, simulated: status === "sent" }, source: input.source ?? "autopilot" }, today));
  await atomically(() => store.decideNudge({ nudgeId: nudge.id, expected: "proposed", patch, taskInserts, taskUpdates, events, podRelease }), DECIDED);
  if (taskInserts.length || taskUpdates.length) await afterTaskChange(store, today);
  return { id: nudge.id, status, applied, employee_id: joiner.id };
}

/**
 * Undo an Autopilot approval: the proposal goes back to "proposed", exactly where a person's Undo leaves it (their
 * approval is never written). Only for what Autopilot decided, by someone who may decide that proposal; one
 * transaction, only if it is still as Autopilot left it. Nothing was really sent (demo), so nothing is recalled.
 * Autopilot never approves it again (src/lib/server/autopilot.ts looks for this event).
 */
export async function undoAutoApproval(input: { actorId: string; nudgeId: string; rejectReason?: RejectReason; source?: string }, store: Store = getStore()) {
  const [nudges] = await Promise.all([store.all<Nudge>("nudges")]);
  const found = nudges.find((n) => n.id === input.nudgeId);
  if (!found || found.decided_by !== AUTOPILOT_ACTOR || found.status === "proposed" || found.status === "dismissed") throw new ActionError("Only an Autopilot approval can be undone here — refreshed", 409, true);
  const { actor, nudge, joiner, today } = await context(store, input.actorId, input.nudgeId, { expected: found.status });
  const now = new Date().toISOString();
  const event = eventRow({ actor: actor.id, action: "nudge.auto_approval_undone", entity: "nudge", entity_id: nudge.id, before: { status: nudge.status, decided_by: AUTOPILOT_ACTOR }, after: { status: "proposed", kind: nudge.kind, employee_id: joiner.id }, source: input.source }, today);
  const patch = { status: "proposed", decided_by: null, decided_at: null, decided_on: null, updated_at: now };
  await atomically(() => store.decideNudge({ nudgeId: nudge.id, expected: nudge.status, patch, events: [event] }), DECIDED);
  // Outcome learning: an undo is neutral unless the person says the recommendation itself was wrong.
  await rewardDecision(store, nudge, "undone", actor, today, input.rejectReason ?? "other");
  return { id: nudge.id, status: "proposed" };
}

export async function editNudge(input: { actorId: string; nudgeId: string; text: string; source?: string }, store: Store = getStore()) {
  const { actor, nudge, today } = await context(store, input.actorId, input.nudgeId);
  const event = eventRow({ actor: actor.id, action: "nudge.edited", entity: "nudge", entity_id: nudge.id, before: { draft_text: nudge.draft_text }, after: { draft_text: input.text.trim() }, source: input.source }, today);
  await atomically(() => store.decideNudge({ nudgeId: nudge.id, expected: "proposed", patch: { draft_text: input.text.trim(), draft_source: "edited", updated_at: new Date().toISOString() }, events: [event] }), DECIDED);
  return { id: nudge.id };
}

export async function dismissNudge(input: { actorId: string; nudgeId: string; reason?: string; rejectReason?: RejectReason; source?: string }, store: Store = getStore()) {
  const { actor, nudge, today } = await context(store, input.actorId, input.nudgeId);
  const now = new Date().toISOString();
  const reason = input.reason?.trim() || null;
  // The one-click reason (defaults to "Other"): stored on the decision; only "Wrong recommendation" counts against the strategy.
  const rejectReason: RejectReason = input.rejectReason ?? "other";
  const event = eventRow({ actor: actor.id, action: "nudge.dismissed", entity: "nudge", entity_id: nudge.id, before: { status: "proposed" }, after: { status: "dismissed", reason, reject_reason: rejectReason }, source: input.source }, today);
  const patch = { status: "dismissed", dismiss_reason: reason, reject_reason: rejectReason, decided_by: actor.id, decided_at: now, decided_on: today, updated_at: now };
  // A dismissed reschedule also clears the postpone request it came from (the meeting keeps its time).
  const change = nudge.kind === "reschedule" ? meetingChange(nudge) : null;
  const meeting = change ? (await store.all<Meeting>("meetings")).find((m) => m.id === change.meeting_id) : undefined;
  if (change && meeting?.request) {
    await atomically(() => store.decideReschedule({ nudgeId: nudge.id, expected: "proposed", patch, events: [event], meeting: { id: meeting.id, expected: change.from, patch: { request: null } } }), DECIDED);
    await rewardDecision(store, nudge, "rejected", actor, today, rejectReason);
    return { id: nudge.id, status: "dismissed" };
  }
  await atomically(() => store.decideNudge({ nudgeId: nudge.id, expected: "proposed", patch, events: [event] }), DECIDED);
  // Outcome learning: −1 for the strategies this proposal chose only if the recommendation was wrong; else recorded at 0.
  await rewardDecision(store, nudge, "rejected", actor, today, rejectReason);
  return { id: nudge.id, status: "dismissed" };
}
