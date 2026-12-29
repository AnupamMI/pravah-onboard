// Policy versions and acknowledgements (server). HR publishes a new version with a one-line "what changed"; in ONE
// atomic write the version row, an "Acknowledge … vN" task for every active joiner who acknowledged an older version,
// the closing of superseded ack tasks, and the events are written (409 if that version was just published). The
// joiner's own click acknowledges: the task records the version (its tags) and the time (completed_at + event).
import "server-only";
import { ackOf, currentVersion, isPolicy, policyVersionId, publishPlan } from "@/lib/policyAcks";
import { simStamp } from "@/lib/timeline";
import type { DocumentRow, Employee, PolicyVersion, Task } from "@/lib/types";
import { ActionError, afterTaskChange, atomically, eventRow, getToday } from "./actions";
import { getStore, loadSnapshot, type Store } from "./store";

export async function publishPolicyVersion(input: { actorId: string; docId: string; note: string; source?: string }, store: Store = getStore()) {
  const snap = await loadSnapshot(store);
  const actor = snap.employees.find((e) => e.id === input.actorId);
  if (!actor) throw new ActionError("Unknown person", 404);
  if (actor.role !== "hr") throw new ActionError("Only HR can publish a policy version", 403);
  const doc = snap.documents.find((d) => d.id === input.docId);
  if (!doc || !isPolicy(doc)) throw new ActionError("Not a policy document", 404);
  const note = input.note.trim();
  if (note.length < 3 || note.length > 300) throw new ActionError("Say in a line what changed (3–300 characters)", 400);
  const all = await store.all<PolicyVersion>("policy_versions"); // every version, also ones "in the future" of a time-travelled date
  const version = currentVersion(doc.id, all) + 1;
  const row: PolicyVersion = { id: policyVersionId(doc.id, version), doc_id: doc.id, version, note, published_by: actor.id, published_on: snap.today };
  const { inserts, superseded } = publishPlan(snap, doc, version);
  const stored = new Map((await store.all<Task>("tasks")).map((t) => [t.id, t]));
  const updates = superseded.map((t) => ({ id: t.id, expected: stored.get(t.id)?.status ?? t.status, patch: { status: "not_needed", updated_by: actor.id } }));
  const events = [
    eventRow({ actor: actor.id, action: "policy.published", entity: "document", entity_id: doc.id, before: { version: version - 1 }, after: { version, title: doc.title, note, ack_tasks: inserts.length, superseded: updates.length }, source: input.source }, snap.today),
    ...inserts.map((t) => eventRow({ actor: actor.id, action: "task.added", entity: "task", entity_id: t.id, before: null, after: { title: t.title, employee_id: t.employee_id, due_date: t.due_date, origin: "policy_ack" }, source: input.source }, snap.today)),
  ];
  await atomically(() => store.publishPolicy({ version: row as unknown as Record<string, unknown>, taskUpdates: updates, taskInserts: inserts as unknown as Record<string, unknown>[], events }), `${doc.title} v${version} was just published by someone else — refreshed`);
  return { doc_id: doc.id, version, ack_tasks: inserts.length, superseded: updates.length };
}

/** The joiner acknowledges the version on their own task: records version + time. Nobody else can do it for them. */
export async function acknowledgePolicy(input: { actorId: string; taskId: string; source?: string }, store: Store = getStore()) {
  const [employees, task, documents, today] = await Promise.all([store.all<Employee>("employees"), store.get<Task>("tasks", input.taskId), store.all<DocumentRow>("documents"), getToday(store)]);
  const actor = employees.find((e) => e.id === input.actorId);
  if (!actor) throw new ActionError("Unknown person", 404);
  const ack = task ? ackOf(task) : null;
  if (!task || !ack) throw new ActionError("Not an acknowledgement task", 404);
  if (task.employee_id !== actor.id) throw new ActionError("Only the joiner can acknowledge their own policy version", 403);
  if (task.status === "completed") return { ok: true, already: true };
  if (task.status === "not_needed") throw new ActionError("This version was replaced by a newer one — acknowledge that one", 409, true);
  const doc = documents.find((d) => d.id === ack.doc_id);
  const at = simStamp(today);
  const event = eventRow({ actor: actor.id, action: "policy.acknowledged", entity: "task", entity_id: task.id, before: { status: task.status }, after: { status: "completed", doc_id: ack.doc_id, version: ack.version, title: doc?.title ?? ack.doc_id, at, employee_id: actor.id }, source: input.source }, today);
  await atomically(() => store.updateTaskStatus(task.id, task.status, { status: "completed", completed_at: at, updated_by: actor.id, verified_by: actor.id, verified_at: at }, event));
  await afterTaskChange(store, today);
  return { ok: true, version: ack.version, at };
}
