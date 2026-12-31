// Every write goes through here: permission check → write → append an `events` row.
// Task status, feedback and approval decisions are atomic and conflict-safe: the row write and its event go through
// one store call (one Postgres transaction), which also checks the row hasn't changed since it was read (409).
import "server-only";
import { DEMO_TODAY } from "@/data/constants";
import { canAddFeedback, canUpdateTask } from "@/lib/permissions";
import { checkinOpen, DAY60_QUESTIONS, WEEK1_QUESTIONS, type Choice } from "@/lib/checkins";
import { EXPECT, EXPECTATION_QUESTIONS } from "@/lib/expectations";
import { exitsAsOf, exitState } from "@/lib/exits";
import { SURVEY_ACTIVITY, surveyOpen, surveyResubmittable } from "@/lib/rules";
import { simStamp, tasksAsOf } from "@/lib/timeline";
import type { Answers, DocumentRow, Employee, ExitRecord, Feedback, FeedbackKind, TemplateActivity, Task, TaskStatus } from "@/lib/types";
import { materialDocs, resolveStatusChange, VerifyError } from "@/lib/verification";
import { getStore, StoreConflict, type EventRow, type Store } from "./store";

export class ActionError extends Error {
  constructor(
    message: string,
    public status = 400,
    /** A concurrent change: the browser refetches and shows the message. */
    public conflict = false,
  ) {
    super(message);
  }
}

export const TASK_CONFLICT = "Someone just changed this task — refreshed";
const CONFLICT = "Someone just changed this — refreshed";

/** Run an atomic store write; a StoreConflict becomes a 409 with `message`. */
export async function atomically<T>(write: () => Promise<T>, message: string = CONFLICT): Promise<T> {
  try {
    return await write();
  } catch (e) {
    if (e instanceof StoreConflict) throw new ActionError(message, 409, true);
    throw e;
  }
}

/** An events row as the atomic writes take it. */
export function eventRow(e: { actor: string; action: string; entity: string; entity_id: string; before?: unknown; after?: unknown; source?: string | null }, on_date: string): EventRow {
  return { actor: e.actor, action: e.action, entity: e.entity, entity_id: e.entity_id, before: e.before ?? null, after: e.after ?? null, source: e.source ?? null, on_date };
}

/** After a task changed: maybe a whole pod just finished a phase together (logged once, as its own event). */
export async function afterTaskChange(store: Store, on_date: string) {
  const { checkPodMilestones } = await import("./pods");
  await checkPodMilestones(store, on_date);
}

export async function getToday(store: Store): Promise<string> {
  const [clock] = await store.all<{ today: string }>("app_clock");
  return String(clock.today).slice(0, 10);
}

/** People and tasks as they were on the simulated date (see src/lib/timeline.ts). */
export async function load(store: Store) {
  const [employees, raw, today] = await Promise.all([store.all<Employee>("employees"), store.all<Task>("tasks"), getToday(store)]);
  const byId = new Map(employees.map((e) => [e.id, e]));
  // `stored`: the rows as written (the concurrency check compares against these, not the time-travel view).
  return { employees, tasks: tasksAsOf(raw, today), stored: new Map(raw.map((t) => [t.id, t])), byId, today };
}

export async function logEvent(
  store: Store,
  e: { actor: string; action: string; entity: string; entity_id: string; before?: unknown; after?: unknown; source?: string | null; on_date?: string },
) {
  const on_date = e.on_date ?? (await getToday(store));
  await store.insert("events", [{ ...e, before: e.before ?? null, after: e.after ?? null, source: e.source ?? null, on_date }]);
  if (e.entity === "task") await afterTaskChange(store, on_date);
}

export async function updateTaskStatus(
  /** expectedStatus: the status the person saw. If the task has moved on since, nothing is written (409). */
  input: { actorId: string; taskId: string; status: TaskStatus; expectedStatus?: TaskStatus; source?: string },
  store: Store = getStore(),
) {
  const { tasks, stored, byId, today } = await load(store);
  const actor = byId.get(input.actorId);
  const task = tasks.find((t) => t.id === input.taskId);
  if (!actor) throw new ActionError("Unknown person", 404);
  if (!task) throw new ActionError("Unknown task", 404);
  const joiner = byId.get(task.employee_id)!;
  if (!canUpdateTask(actor, task, joiner)) throw new ActionError(`${actor.name} can't update “${task.title}”`, 403);
  if (input.expectedStatus && input.expectedStatus !== task.status) throw new ActionError(TASK_CONFLICT, 409, true);
  if (task.status === input.status) return task;
  // Exit flow: closed onboarding work is read-only history; after the last working day the whole profile is.
  if (task.status === "not_needed" || input.status === "not_needed") throw new ActionError("This task was closed as not needed — it's kept read-only", 409);
  // A policy acknowledgement is the joiner's own "I acknowledge vN" click (src/lib/server/policies.ts), not a status tick.
  if (task.origin === "policy_ack") throw new ActionError("Use “I acknowledge” on this task — it records the policy version and the time", 400);
  const exit = exitsAsOf(await store.all<ExitRecord>("exits"), today).find((x) => x.employee_id === joiner.id);
  if (exit && exitState(exit, today) === "left") throw new ActionError(`${joiner.name.split(" ")[0]} has left — the profile is read-only`, 409);
  if (exit?.kind === "not_joining") throw new ActionError(`${joiner.name.split(" ")[0]} isn't joining — the plan is closed`, 409);

  // Evidence rules (src/lib/verification.ts): a knowledge check can't be ticked off, a meeting needs its counterpart.
  const [activities, documents] = await Promise.all([store.all<TemplateActivity>("template_activities"), store.all<DocumentRow>("documents")]);
  const approved = new Set(documents.filter((d) => d.approved !== false).map((d) => d.id));
  let r;
  try {
    r = resolveStatusChange(actor, task, joiner, input.status, materialDocs(task, activities, approved));
  } catch (e) {
    if (e instanceof VerifyError) throw new ActionError(e.message, e.status);
    throw e;
  }
  if (r.status === task.status) return task;
  const stamp = simStamp(today);
  const patch = {
    status: r.status,
    completed_at: r.status === "completed" ? stamp : null,
    verified_by: r.status === "completed" ? r.verified_by : null,
    verified_at: r.status === "completed" && r.verified_by ? stamp : null,
    updated_by: actor.id,
  };
  // One transaction: the status is still what we read → update the task and append its event; otherwise neither (409).
  const event = eventRow({ actor: actor.id, action: r.action, entity: "task", entity_id: task.id, before: { status: task.status }, after: { status: r.status, title: task.title, employee_id: task.employee_id, verified_by: patch.verified_by }, source: input.source }, today);
  await atomically(() => store.updateTaskStatus(task.id, stored.get(task.id)!.status, patch, event), TASK_CONFLICT);
  await afterTaskChange(store, today);
  // Outcome learning: a task a proposal asked for, done within 3 working days (+1) or later (−1).
  if (r.status === "completed") await (await import("./learning")).rewardTask(store, task, today);
  return { ...task, ...patch };
}

export async function addFeedback(
  input: { actorId: string; employeeId: string; kind: FeedbackKind; rating: number | null; text: string; answers?: Answers | null; source?: string },
  store: Store = getStore(),
) {
  const { tasks, stored, byId, today } = await load(store);
  const existing = await store.all<Feedback>("feedback");
  const actor = byId.get(input.actorId);
  const joiner = byId.get(input.employeeId);
  if (!actor || !joiner || joiner.role !== "joiner") throw new ActionError("Unknown person", 404);
  if (!canAddFeedback(actor, joiner, input.kind)) throw new ActionError(`${actor.name} can't add this feedback for ${joiner.name}`, 403);

  const isSurvey = input.kind === "day30_survey" || input.kind === "day90_survey";
  const own = tasks.filter((t) => t.employee_id === joiner.id);
  // Day-30: once submitted it can be answered again (the latest counts; earlier answers are kept).
  if (isSurvey && !surveyOpen(input.kind as keyof typeof SURVEY_ACTIVITY, own, today) && !surveyResubmittable(input.kind as keyof typeof SURVEY_ACTIVITY, own, today)) {
    throw new ActionError("This survey isn't open yet", 409);
  }
  // Week-1 check-in, Day-60 survey and the pre-joining expectations: fixed journey-day windows, once each.
  const once = input.kind === "week1_checkin" || input.kind === "day60_survey" || input.kind === "expectations";
  if (input.kind === "week1_checkin" || input.kind === "day60_survey" || input.kind === "expectations") {
    const mine = existing.filter((f) => f.employee_id === joiner.id && String(f.created_at).slice(0, 10) <= today).map((f) => ({ ...f, created_at: String(f.created_at) }));
    if (!checkinOpen(input.kind, joiner, mine, today)) throw new ActionError(mine.some((f) => f.kind === input.kind) ? "Already answered — thank you" : "This check-in isn't open right now", 409);
  }
  const answers = cleanAnswers(input.kind, input.answers ?? null);
  // Day-60: one number for the HR summary — the average of its two ratings.
  const rating = input.kind === "day60_survey" && answers ? Math.round(((answers.integration as number) + (answers.confidence as number)) / 2) : input.rating;

  const row: Feedback = {
    id: crypto.randomUUID(),
    employee_id: joiner.id,
    author_id: actor.id,
    kind: input.kind,
    rating,
    text: input.text.trim(),
    answers,
    created_at: simStamp(today), // simulated day, so moving the clock back hides it
  };
  // Submitting a survey completes its task — in the same transaction as the feedback row and both events.
  const surveyTask = isSurvey ? own.find((t) => t.id.endsWith(`__${SURVEY_ACTIVITY[input.kind as keyof typeof SURVEY_ACTIVITY]}`) && t.status !== "completed") : undefined;
  await atomically(
    () =>
      store.addFeedback({
        feedback: row as unknown as Record<string, unknown>,
        event: eventRow({ actor: actor.id, action: "feedback.added", entity: "feedback", entity_id: row.id, after: { kind: row.kind, rating: row.rating, employee_id: joiner.id }, source: input.source }, today),
        onceUntil: once ? today : null,
        task: surveyTask
          ? {
              id: surveyTask.id,
              expected: stored.get(surveyTask.id)!.status,
              patch: { status: "completed", completed_at: row.created_at, updated_by: actor.id, verified_by: "survey", verified_at: row.created_at },
              event: eventRow({ actor: actor.id, action: "task.status_changed", entity: "task", entity_id: surveyTask.id, before: { status: surveyTask.status }, after: { status: "completed", title: surveyTask.title, employee_id: joiner.id }, source: input.source }, today),
            }
          : null,
      }),
    once ? "Already answered — thank you" : CONFLICT,
  );
  if (surveyTask) await afterTaskChange(store, today);
  return row;
}

/** Time slider: move the simulated "today". HR only. Moving the date never undoes work — it only changes what's due. */
export async function setClock(input: { actorId: string; today: string; source?: string }, store: Store = getStore()) {
  const { byId } = await load(store);
  const actor = byId.get(input.actorId);
  if (!actor) throw new ActionError("Unknown person", 404);
  // Moving the date is an HR demo control. Resetting back to the canonical demo date is allowed for everyone
  // (it only undoes a move), so the "Simulated date · Reset" chip works on every dashboard. Both are logged.
  if (actor.role !== "hr" && input.today !== DEMO_TODAY) throw new ActionError("Only HR can move the simulated date", 403);
  const before = await getToday(store);
  if (before === input.today) return { today: before };
  await store.update("app_clock", 1, { today: input.today, updated_at: new Date().toISOString() });
  await logEvent(store, { actor: actor.id, action: "clock.moved", entity: "app_clock", entity_id: "1", before: { today: before }, after: { today: input.today }, source: input.source, on_date: input.today });
  return { today: input.today };
}

/** Keep only the questions a kind asks, with the right type; text answers trimmed. Throws on a missing required answer. */
export function cleanAnswers(kind: FeedbackKind, raw: Answers | null): Answers | null {
  const str = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, EXPECT.ANSWER_MAX) : "");
  const scale = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 5 ? v : null);
  const need = (a: Answers, keys: string[], what: string) => {
    if (keys.some((k) => a[k] === null || a[k] === "")) throw new ActionError(`Please answer: ${what}`, 400);
    return a;
  };
  const exp = () => Object.fromEntries(EXPECTATION_QUESTIONS.map((q) => [q.key, str(raw?.[q.key])])) as Answers;
  switch (kind) {
    case "expectations":
      return need(exp(), ["work", "success"], "what you expect to work on and what success looks like");
    case "day30_survey": {
      if (!raw) return null;
      const a: Answers = { ...exp(), role_match: scale(raw.role_match) };
      return a.work || a.role_match !== null ? a : null;
    }
    case "week1_checkin": {
      const ok = (v: unknown): Choice | null => (v === "yes" || v === "partly" || v === "no" ? v : null);
      return need(Object.fromEntries(WEEK1_QUESTIONS.map((q) => [q.key, ok(raw?.[q.key])])) as Answers, WEEK1_QUESTIONS.map((q) => q.key), "all three questions");
    }
    case "day60_survey": {
      const a = Object.fromEntries(DAY60_QUESTIONS.map((q) => [q.key, q.type === "scale" ? scale(raw?.[q.key]) : str(raw?.[q.key])])) as Answers;
      return need(a, ["integration", "confidence"], "both ratings");
    }
    default:
      return null;
  }
}
