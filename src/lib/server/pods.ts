// Onboarding pods (server): shared milestones, HR reassignment, private opt-out.
import "server-only";
import { assignPod, milestoneKey, newPodMilestones, podsOf } from "@/lib/pods";
import { exitsAsOf } from "@/lib/exits";
import type { AppEvent, Employee, ExitRecord, PodMember, Task } from "@/lib/types";
import { ActionError, logEvent } from "./actions";
import { getStore, type Store } from "./store";

const today = async (store: Store) => String((await store.all<{ today: string }>("app_clock"))[0]?.today ?? "").slice(0, 10);

/**
 * Called after any task change: if every member of a pod has now finished a phase, log one `pod.milestone` event
 * (members see the celebration; the Nudge agent proposes a pod lunch to HR for Days 1–30). Idempotent.
 */
export async function checkPodMilestones(store: Store = getStore(), onDate?: string) {
  const [members, employees, tasks, events, exits] = await Promise.all([store.all<PodMember>("pod_members"), store.all<Employee>("employees"), store.all<Task>("tasks"), store.all<AppEvent>("events"), store.all<ExitRecord>("exits")]);
  if (!members.length) return [];
  const day = onDate ?? (await today(store));
  const exited = new Set(exitsAsOf(exits, day).map((x) => x.employee_id));
  const asOfTasks = tasks.filter((t) => !t.completed_at || String(t.completed_at).slice(0, 10) <= day).map((t) => (t.completed_at && String(t.completed_at).slice(0, 10) > day ? { ...t, status: "in_progress" as const } : t));
  const fresh = newPodMilestones(podsOf(members, employees), asOfTasks, events.filter((e) => String(e.on_date ?? e.at).slice(0, 10) <= day), exited);
  for (const m of fresh) {
    await store.insert("events", [{ actor: "system", action: "pod.milestone", entity: "pod", entity_id: milestoneKey(m), before: null, after: { pod_id: m.pod_id, phase: m.phase, members: m.member_ids }, source: null, on_date: day }]);
  }
  return fresh;
}

/** A joiner opts out of (or back into) their pod. Private: no event, and opted-out rows never reach the snapshot. */
export async function setPodOptOut(input: { actorId: string; optOut: boolean }, store: Store = getStore()) {
  const [members, employees] = await Promise.all([store.all<PodMember>("pod_members"), store.all<Employee>("employees")]);
  const me = employees.find((e) => e.id === input.actorId);
  if (!me || me.role !== "joiner") throw new ActionError("Only joiners can opt out of a pod", 403);
  const row = members.find((m) => m.employee_id === me.id);
  if (!row) throw new ActionError("You aren't in a pod yet", 404);
  await store.update("pod_members", row.id, { opted_out: input.optOut });
  return { ok: true, optedOut: input.optOut };
}

/** Is this joiner opted out? Only ever answered to the joiner themself. */
export async function myPodStatus(actorId: string, store: Store = getStore()) {
  const members = await store.all<PodMember>("pod_members");
  const row = members.find((m) => m.employee_id === actorId);
  return { inPod: !!row, optedOut: !!row?.opted_out };
}

/** HR moves a joiner to another pod (or a new one). Logged; no ranking or completion data involved. */
export async function reassignPod(input: { actorId: string; employeeId: string; podId: string | "new"; source?: string }, store: Store = getStore()) {
  const [members, employees] = await Promise.all([store.all<PodMember>("pod_members"), store.all<Employee>("employees")]);
  const hr = employees.find((e) => e.id === input.actorId);
  if (!hr || hr.role !== "hr") throw new ActionError("Only HR can reassign pods", 403);
  const joiner = employees.find((e) => e.id === input.employeeId && e.role === "joiner");
  if (!joiner) throw new ActionError("Unknown joiner", 404);
  const row = members.find((m) => m.employee_id === joiner.id);
  if (row?.opted_out) throw new ActionError("This person isn't in a pod", 409);
  const target = input.podId === "new" ? `pod_${String(joiner.joining_date).replace(/-/g, "")}_${joiner.id.slice(4)}` : input.podId;
  if (input.podId !== "new" && !members.some((m) => m.pod_id === target && !m.opted_out)) throw new ActionError("Unknown pod", 404);
  if (row) await store.update("pod_members", row.id, { pod_id: target, assigned_by: hr.id });
  else await store.insert("pod_members", [{ id: joiner.id, employee_id: joiner.id, pod_id: target, opted_out: false, assigned_by: hr.id }]);
  await logEvent(store, { actor: hr.id, action: "pod.reassigned", entity: "pod", entity_id: target, before: { pod_id: row?.pod_id ?? null }, after: { pod_id: target, employee_id: joiner.id }, source: input.source });
  await checkPodMilestones(store);
  return { ok: true, podId: target };
}

/** New joiner (HR "Add new joiner"): join a pod from the same week with room, or start a new one. */
export async function addToPod(joiner: Employee, store: Store = getStore()) {
  const [members, employees] = await Promise.all([store.all<PodMember>("pod_members"), store.all<Employee>("employees")]);
  const pod_id = assignPod(joiner, members, employees);
  await store.insert("pod_members", [{ id: joiner.id, employee_id: joiner.id, pod_id, opted_out: false, assigned_by: "system" }]);
  return pod_id;
}
