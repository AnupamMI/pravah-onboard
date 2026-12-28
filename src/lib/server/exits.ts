// Exit flow (server): HR or the manager records "Not joining" / "Leaving", or a withdrawal. Each is ONE atomic store
// write (Postgres exit_write): the exit row + every task close / restore + exit-task inserts / deletes + the events,
// only if nothing changed since it was read — otherwise nothing (409). The follow-ups that touch other people
// (cancel IT requests, tell the buddy and manager, release the pod seat) are NOT done here: the Follow-up agent
// proposes them and a person approves each one in the queue.
import "server-only";
import { canRaiseExit, cleanExitSurvey, closePatches, EXIT_SURVEY_TASK, exitPlanTasks, exitProblem, exitsAsOf, exitSignals, exitState, restorePlan, type ExitSurveyRow } from "@/lib/exits";
import { simStamp, tasksAsOf } from "@/lib/timeline";
import type { Employee, ExitKind, ExitReason, ExitRecord, Feedback, Pulse, Task } from "@/lib/types";
import { ActionError, afterTaskChange, atomically, eventRow, getToday } from "./actions";
import { getStore, type Store } from "./store";

const CHANGED = "This joiner's status was just changed by someone else — refreshed";

async function context(store: Store, actorId: string, employeeId: string) {
  const [employees, raw, exits, today] = await Promise.all([store.all<Employee>("employees"), store.all<Task>("tasks"), store.all<ExitRecord>("exits"), getToday(store)]);
  const actor = employees.find((e) => e.id === actorId);
  const joiner = employees.find((e) => e.id === employeeId && e.role === "joiner");
  if (!actor) throw new ActionError("Unknown person", 404);
  if (!joiner) throw new ActionError("Joiner not found", 404);
  if (!canRaiseExit(actor, joiner)) throw new ActionError(`${actor.name} can't change ${joiner.name}'s status — HR or their manager can`, 403);
  const stored = new Map(raw.map((t) => [t.id, t]));
  const tasks = tasksAsOf(raw, today).filter((t) => t.employee_id === joiner.id);
  const current = exitsAsOf(exits, today).find((x) => x.employee_id === joiner.id) ?? null;
  const hr = employees.find((e) => e.role === "hr");
  return { actor, joiner, tasks, stored, current, today, hr, row: exits.find((x) => x.id === joiner.id) ?? null };
}

export async function raiseExit(
  input: { actorId: string; employeeId: string; kind: ExitKind; reason: ExitReason; note?: string | null; lastDay?: string | null; source?: string },
  store: Store = getStore(),
) {
  const { actor, joiner, tasks, stored, current, today, hr } = await context(store, input.actorId, input.employeeId);
  if (current) throw new ActionError(`${joiner.name.split(" ")[0]} is already marked “${current.kind === "leaving" ? "Leaving" : "Not joining"}” — refreshed`, 409, true);
  const lastDay = input.kind === "leaving" ? (input.lastDay ?? null) : null;
  const problem = exitProblem(input.kind, joiner, today, lastDay);
  if (problem) throw new ActionError(problem, 400);
  if (!hr) throw new ActionError("No HR partner in the data", 500);

  const exit: ExitRecord = {
    id: joiner.id,
    employee_id: joiner.id,
    kind: input.kind,
    reason: input.reason,
    note: input.note?.trim().slice(0, 300) || null,
    last_day: lastDay,
    raised_by: actor.id,
    raised_on: today,
    status: "active",
    withdrawn_by: null,
    withdrawn_on: null,
    department: joiner.department,
  };
  const closes = closePatches(tasks, input.kind, today, actor.id).map((c) => ({ ...c, expected: stored.get(c.id)!.status }));
  const inserts = input.kind === "leaving" ? exitPlanTasks(joiner, lastDay!, today, hr.id).filter((t) => !stored.has(t.id)) : [];
  const events = [
    eventRow(
      {
        actor: actor.id,
        action: input.kind === "leaving" ? "exit.leaving" : "exit.not_joining",
        entity: "employee",
        entity_id: joiner.id,
        before: { status: "active" },
        after: { status: input.kind, employee_id: joiner.id, name: joiner.name, reason: input.reason, last_day: lastDay, tasks_closed: closes.length, exit_tasks: inserts.length },
        source: input.source,
      },
      today,
    ),
  ];
  await atomically(
    () => store.writeExit({ employeeId: joiner.id, expected: "none", exit: exit as unknown as Record<string, unknown>, taskUpdates: closes, taskInserts: inserts as unknown as Record<string, unknown>[], taskDeletes: [], events }),
    CHANGED,
  );
  await afterTaskChange(store, today);
  return { employee_id: joiner.id, kind: input.kind, closed: closes.length, added: inserts.length };
}

/** "Resignation withdrawn" (or "Joining after all"): the plan comes back exactly as it was; the exit tasks go. */
export async function withdrawExit(input: { actorId: string; employeeId: string; source?: string }, store: Store = getStore()) {
  const { actor, joiner, current, today, row } = await context(store, input.actorId, input.employeeId);
  if (!current || !row) throw new ActionError(`${joiner.name.split(" ")[0]} has no open exit — refreshed`, 409, true);
  if (exitState(current, today) === "left") throw new ActionError(`${joiner.name.split(" ")[0]} has already left — the profile is read-only`, 409);
  // Restore from the STORED rows (the exact values written at exit time).
  const raw = (await store.all<Task>("tasks")).filter((t) => t.employee_id === joiner.id);
  const plan = restorePlan(raw);
  const exit = { ...row, status: "withdrawn", withdrawn_by: actor.id, withdrawn_on: today };
  const events = [
    eventRow(
      {
        actor: actor.id,
        action: "exit.withdrawn",
        entity: "employee",
        entity_id: joiner.id,
        before: { status: current.kind },
        after: { status: "active", employee_id: joiner.id, name: joiner.name, tasks_restored: plan.updates.length, exit_tasks_removed: plan.deletes.length },
        source: input.source,
      },
      today,
    ),
  ];
  await atomically(() => store.writeExit({ employeeId: joiner.id, expected: "active", exit: exit as unknown as Record<string, unknown>, taskUpdates: plan.updates, taskInserts: [], taskDeletes: plan.deletes, events }), CHANGED);
  await afterTaskChange(store, today);
  return { employee_id: joiner.id, restored: plan.updates.length, removed: plan.deletes.length };
}

/** The private note, for HR and the joiner's manager only. */
export async function exitNote(input: { actorId: string; employeeId: string }, store: Store = getStore()) {
  const { current, row } = await context(store, input.actorId, input.employeeId);
  return { note: current ? (row?.note ?? null) : null };
}

/**
 * Anonymous exit survey, by the leaver. Stored with NO person id and no department; the onboarding signals the
 * Analyst compares against are computed here by rules and stored as counts/flags only. Completing the optional survey
 * task is the only trace that this person answered — never what they answered.
 */
export async function submitExitSurvey(input: { actorId: string; answers: unknown; source?: string }, store: Store = getStore()) {
  const [employees, raw, exits, feedback, pulses, today] = await Promise.all([store.all<Employee>("employees"), store.all<Task>("tasks"), store.all<ExitRecord>("exits"), store.all<Feedback>("feedback"), store.all<Pulse>("pulses"), getToday(store)]);
  const me = employees.find((e) => e.id === input.actorId && e.role === "joiner");
  if (!me) throw new ActionError("Only the person leaving can answer the exit survey", 403);
  const exit = exitsAsOf(exits, today).find((x) => x.employee_id === me.id);
  if (!exit || exit.kind !== "leaving") throw new ActionError("The exit survey is only for people who are leaving", 403);
  const tasks = tasksAsOf(raw, today);
  const task = tasks.find((t) => t.id === `${me.id}__${EXIT_SURVEY_TASK}`);
  if (task?.status === "completed") throw new ActionError("Already answered — thank you", 409);
  let clean;
  try {
    clean = cleanExitSurvey(input.answers);
  } catch (e) {
    throw new ActionError((e as Error).message, 400);
  }
  const survey: ExitSurveyRow = {
    id: `xs_${crypto.randomUUID().slice(0, 12)}`,
    created_on: today,
    answers: clean.answers,
    text: clean.text,
    signals: exitSignals(me, exit, tasks, feedback.filter((f) => String(f.created_at).slice(0, 10) <= today), pulses.filter((p) => String(p.created_at).slice(0, 10) <= today), today),
  };
  const stamp = simStamp(today);
  await atomically(
    () =>
      store.submitExitSurvey({
        survey: survey as unknown as Record<string, unknown>,
        task: task ? { id: task.id, expected: task.status, patch: { status: "completed", completed_at: stamp, verified_by: "survey", verified_at: stamp, updated_by: me.id } } : null,
        // The task event says only that the optional survey task is done — no answers, no survey id.
        event: task ? eventRow({ actor: me.id, action: "task.status_changed", entity: "task", entity_id: task.id, before: { status: task.status }, after: { status: "completed", title: task.title, employee_id: me.id }, source: input.source }, today) : null,
      }),
    "Already answered — thank you",
  );
  return { ok: true };
}

/** Exit surveys as of the simulated date (server only — they never reach the snapshot). */
export async function exitSurveys(store: Store, today: string): Promise<ExitSurveyRow[]> {
  return (await store.all<ExitSurveyRow>("exit_surveys")).filter((s) => String(s.created_on).slice(0, 10) <= today);
}
