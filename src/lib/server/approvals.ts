// Human decisions on agent proposals. This is the ONLY path from "proposed" to "sent"/"approved".
// Approve: reminder/escalation → status "sent" (SIMULATED — nothing leaves the app); plan change → tasks are
// changed (origin = agent_plan_change) and status "approved". Dismiss → "dismissed" with an optional reason.
// Each decision is ONE atomic store write (one Postgres transaction): nudge + task changes + every event, and only if
// the proposal is still "proposed" and each moved task is unchanged since it was read — otherwise nothing (409).
import "server-only";
import { canDecideNudge } from "@/lib/permissions";
import { applyPlanChanges } from "@/lib/planChange";
import { tasksAsOf } from "@/lib/timeline";
import type { Employee, Nudge, Task } from "@/lib/types";
import { ActionError, afterTaskChange, atomically, eventRow } from "./actions";
import { getStore, type EventRow, type Store } from "./store";

const DECIDED = "This proposal was just decided by someone else — refreshed";

async function context(store: Store, actorId: string, nudgeId: string) {
  const [employees, nudges, [clock]] = await Promise.all([store.all<Employee>("employees"), store.all<Nudge>("nudges"), store.all<{ today: string }>("app_clock")]);
  const actor = employees.find((e) => e.id === actorId);
  const nudge = nudges.find((n) => n.id === nudgeId);
  if (!actor) throw new ActionError("Unknown person", 404);
  const today = String(clock.today).slice(0, 10);
  // Time travel: a proposal made (or decided) after the simulated date hasn't happened yet.
  if (!nudge || (nudge.created_on && nudge.created_on > today) || (nudge.decided_on && nudge.decided_on > today)) throw new ActionError("Proposal not found", 404);
  const joiner = employees.find((e) => e.id === nudge.employee_id);
  if (!joiner) throw new ActionError("Unknown joiner", 404);
  if (!canDecideNudge(actor, joiner)) throw new ActionError(`${actor.name} can't decide proposals for ${joiner.name}`, 403);
  if (nudge.status !== "proposed") throw new ActionError(`This proposal was already ${nudge.status === "sent" ? "sent" : nudge.status} — refreshed`, 409, true);
  return { actor, nudge, joiner, today };
}

export async function approveNudge(input: { actorId: string; nudgeId: string; text?: string; source?: string }, store: Store = getStore()) {
  const { actor, nudge, joiner, today } = await context(store, input.actorId, input.nudgeId);
  const edited = input.text !== undefined && input.text.trim() !== nudge.draft_text.trim();
  const now = new Date().toISOString();
  let applied: { added: string[]; moved: string[] } | null = null;
  const taskInserts: Record<string, unknown>[] = [];
  const taskUpdates: { id: string; expected: string; patch: Record<string, unknown> }[] = [];
  const events: EventRow[] = [];

  if (nudge.kind === "plan_change") {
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
  await atomically(() => store.decideNudge({ nudgeId: nudge.id, expected: "proposed", patch, taskInserts, taskUpdates, events, podRelease }), DECIDED);
  if (taskInserts.length || taskUpdates.length) await afterTaskChange(store, today);
  return { id: nudge.id, status, applied, employee_id: joiner.id };
}

export async function editNudge(input: { actorId: string; nudgeId: string; text: string; source?: string }, store: Store = getStore()) {
  const { actor, nudge, today } = await context(store, input.actorId, input.nudgeId);
  const event = eventRow({ actor: actor.id, action: "nudge.edited", entity: "nudge", entity_id: nudge.id, before: { draft_text: nudge.draft_text }, after: { draft_text: input.text.trim() }, source: input.source }, today);
  await atomically(() => store.decideNudge({ nudgeId: nudge.id, expected: "proposed", patch: { draft_text: input.text.trim(), draft_source: "edited", updated_at: new Date().toISOString() }, events: [event] }), DECIDED);
  return { id: nudge.id };
}

export async function dismissNudge(input: { actorId: string; nudgeId: string; reason?: string; source?: string }, store: Store = getStore()) {
  const { actor, nudge, today } = await context(store, input.actorId, input.nudgeId);
  const now = new Date().toISOString();
  const reason = input.reason?.trim() || null;
  const event = eventRow({ actor: actor.id, action: "nudge.dismissed", entity: "nudge", entity_id: nudge.id, before: { status: "proposed" }, after: { status: "dismissed", reason }, source: input.source }, today);
  await atomically(() => store.decideNudge({ nudgeId: nudge.id, expected: "proposed", patch: { status: "dismissed", dismiss_reason: reason, decided_by: actor.id, decided_at: now, decided_on: today, updated_at: now }, events: [event] }), DECIDED);
  return { id: nudge.id, status: "dismissed" };
}
