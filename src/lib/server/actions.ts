// Every write goes through here: permission check → write → append an `events` row.
import "server-only";
import { DEMO_TODAY } from "@/data/constants";
import { canAddFeedback, canUpdateTask } from "@/lib/permissions";
import { checkinOpen, DAY60_QUESTIONS, WEEK1_QUESTIONS, type Choice } from "@/lib/checkins";
import { EXPECT, EXPECTATION_QUESTIONS } from "@/lib/expectations";
import { SURVEY_ACTIVITY, surveyOpen } from "@/lib/rules";
import { simStamp, tasksAsOf } from "@/lib/timeline";
import type { Answers, DocumentRow, Employee, Feedback, FeedbackKind, TemplateActivity, Task, TaskStatus } from "@/lib/types";
import { materialDocs, resolveStatusChange, VerifyError } from "@/lib/verification";
import { getStore, type Store } from "./store";

export class ActionError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export async function getToday(store: Store): Promise<string> {
  const [clock] = await store.all<{ today: string }>("app_clock");
  return String(clock.today).slice(0, 10);
}

/** People and tasks as they were on the simulated date (see src/lib/timeline.ts). */
export async function load(store: Store) {
  const [employees, raw, today] = await Promise.all([store.all<Employee>("employees"), store.all<Task>("tasks"), getToday(store)]);
  const byId = new Map(employees.map((e) => [e.id, e]));
  return { employees, tasks: tasksAsOf(raw, today), byId, today };
}

export async function logEvent(
  store: Store,
  e: { actor: string; action: string; entity: string; entity_id: string; before?: unknown; after?: unknown; source?: string | null; on_date?: string },
) {
  const on_date = e.on_date ?? (await getToday(store));
  await store.insert("events", [{ ...e, before: e.before ?? null, after: e.after ?? null, source: e.source ?? null, on_date }]);
  // A task changed: maybe a whole pod just finished a phase together (logged once, as its own event).
  if (e.entity === "task") {
    const { checkPodMilestones } = await import("./pods");
    await checkPodMilestones(store, on_date);
  }
}

export async function updateTaskStatus(
  input: { actorId: string; taskId: string; status: TaskStatus; source?: string },
  store: Store = getStore(),
) {
  const { tasks, byId, today } = await load(store);
  const actor = byId.get(input.actorId);
  const task = tasks.find((t) => t.id === input.taskId);
  if (!actor) throw new ActionError("Unknown person", 404);
  if (!task) throw new ActionError("Unknown task", 404);
  const joiner = byId.get(task.employee_id)!;
  if (!canUpdateTask(actor, task, joiner)) throw new ActionError(`${actor.name} can't update “${task.title}”`, 403);
  if (task.status === input.status) return task;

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
  await store.update("tasks", task.id, patch);
  await logEvent(store, {
    actor: actor.id,
    action: r.action,
    entity: "task",
    entity_id: task.id,
    before: { status: task.status },
    after: { status: r.status, title: task.title, employee_id: task.employee_id, verified_by: patch.verified_by },
    source: input.source,
  });
  return { ...task, ...patch };
}

export async function addFeedback(
  input: { actorId: string; employeeId: string; kind: FeedbackKind; rating: number | null; text: string; answers?: Answers | null; source?: string },
  store: Store = getStore(),
) {
  const { tasks, byId, today } = await load(store);
  const existing = await store.all<Feedback>("feedback");
  const actor = byId.get(input.actorId);
  const joiner = byId.get(input.employeeId);
  if (!actor || !joiner || joiner.role !== "joiner") throw new ActionError("Unknown person", 404);
  if (!canAddFeedback(actor, joiner, input.kind)) throw new ActionError(`${actor.name} can't add this feedback for ${joiner.name}`, 403);

  const isSurvey = input.kind === "day30_survey" || input.kind === "day90_survey";
  const own = tasks.filter((t) => t.employee_id === joiner.id);
  if (isSurvey && !surveyOpen(input.kind as keyof typeof SURVEY_ACTIVITY, own, today)) {
    throw new ActionError("This survey isn't open yet", 409);
  }
  // Week-1 check-in, Day-60 survey and the pre-joining expectations: fixed journey-day windows, once each.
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
  await store.insert("feedback", [row as unknown as Record<string, unknown>]);
  await logEvent(store, { actor: actor.id, action: "feedback.added", entity: "feedback", entity_id: row.id, after: { kind: row.kind, rating: row.rating, employee_id: joiner.id }, source: input.source });

  // Submitting a survey completes its task.
  if (isSurvey) {
    const surveyTask = own.find((t) => t.id.endsWith(`__${SURVEY_ACTIVITY[input.kind as keyof typeof SURVEY_ACTIVITY]}`));
    if (surveyTask) {
      await store.update("tasks", surveyTask.id, { status: "completed", completed_at: row.created_at, updated_by: actor.id, verified_by: "survey", verified_at: row.created_at });
      await logEvent(store, { actor: actor.id, action: "task.status_changed", entity: "task", entity_id: surveyTask.id, before: { status: surveyTask.status }, after: { status: "completed", title: surveyTask.title, employee_id: joiner.id }, source: input.source });
    }
  }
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
