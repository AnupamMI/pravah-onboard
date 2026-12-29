// Policy acknowledgements. Every policy document starts at v1, acknowledged through its knowledge check (a quiz or
// quiz + acknowledgement task in the plan). When HR publishes a new version (v2, v3…), every active joiner who had
// acknowledged an older version gets an "Acknowledge <policy> vN" task (origin "policy_ack"): the joiner's click
// records the version and the time. An older open ack task is closed as superseded. Pure — shared by server and UI.
import { addDays, diffDays } from "./dates";
import { exitOf } from "./exits";
import type { DocumentRow, Employee, PolicyVersion, Snapshot, Task, TemplateActivity } from "./types";
export type { PolicyVersion };
import { isQuiz, materialDocs } from "./verification";
import { currentPhase } from "./views";

export const ACK = {
  /** Days a joiner has to acknowledge a new version. */
  DUE_DAYS: 7,
  /** The Follow-up agent drafts a reminder once an acknowledgement has been open this long (before it's overdue). */
  REMIND_AFTER_DAYS: 3,
} as const;


export const isPolicy = (d: Pick<DocumentRow, "kind">) => d.kind === "policy";
export const policyVersionId = (docId: string, version: number) => `${docId}@v${version}`;
export const ackTaskId = (employeeId: string, docId: string, version: number) => `${employeeId}__ack_${docId}_v${version}`;

/** The current version of a policy: the highest published, else 1 (the document as seeded). */
export function currentVersion(docId: string, versions: PolicyVersion[]): number {
  return versions.filter((v) => v.doc_id === docId).reduce((m, v) => Math.max(m, v.version), 1);
}

/** The policy and version an acknowledgement task is for (from its tags), or null for any other task. */
export function ackOf(t: Pick<Task, "origin" | "tags">): { doc_id: string; version: number } | null {
  if (t.origin !== "policy_ack") return null;
  const doc = t.tags.find((x) => x.startsWith("doc:"))?.slice(4);
  const v = Number(t.tags.find((x) => x.startsWith("v:"))?.slice(2));
  return doc && v ? { doc_id: doc, version: v } : null;
}

/** The task that holds a joiner's acknowledgement of a version: v1 = the plan's knowledge check on that document. */
export function ackTasks(tasks: Task[], activities: TemplateActivity[], employeeId: string, docId: string, version: number): Task[] {
  const mine = tasks.filter((t) => t.employee_id === employeeId);
  if (version === 1) return mine.filter((t) => isQuiz(t.verify) && materialDocs(t, activities).includes(docId));
  return mine.filter((t) => {
    const a = ackOf(t);
    return a?.doc_id === docId && a.version === version;
  });
}

/** The highest version this joiner has acknowledged (0 = none yet). */
export function latestAck(tasks: Task[], activities: TemplateActivity[], employeeId: string, docId: string, upTo: number): number {
  for (let v = upTo; v >= 1; v--) if (ackTasks(tasks, activities, employeeId, docId, v).some((t) => t.status === "completed")) return v;
  return 0;
}

/** The new "Acknowledge … vN" task for one joiner (due in ACK.DUE_DAYS, owned by the joiner, mandatory). */
export function ackTask(joiner: Employee, doc: Pick<DocumentRow, "id" | "title">, version: number, today: string): Task {
  const day = joiner.joining_date ? diffDays(joiner.joining_date, today) : 0;
  const phase = currentPhase(day);
  return {
    id: ackTaskId(joiner.id, doc.id, version),
    employee_id: joiner.id,
    activity_id: null,
    title: `Acknowledge ${doc.title} v${version}`,
    phase: phase === "done" ? "post" : phase,
    owner_role: "joiner",
    owner_id: joiner.id,
    mandatory: true,
    tags: ["policy_ack", "compliance", `doc:${doc.id}`, `v:${version}`],
    start_date: today,
    due_date: addDays(today, ACK.DUE_DAYS),
    status: "not_started",
    completed_at: null,
    updated_by: null,
    origin: "policy_ack",
    adapted_note: null,
    adapted_on: null,
    adapted_prev: null,
    verify: "none",
    verified_by: null,
    verified_at: null,
    opened_docs: [],
    opened_at: null,
    time_spent_s: 0,
    read_progress: {},
    talk_prompts: null,
    talk_source: null,
    discussed_by: null,
    discussed_at: null,
    closed_reason: null,
    closed_on: today, // the day it was added (time travel hides it before then)
    exit_prev: null,
  } satisfies Task;
}

/**
 * Publishing vN: who gets a new acknowledgement task (active joiners — not leaving or not joining — who acknowledged an
 * older version) and which open older acknowledgement tasks are now superseded.
 */
export function publishPlan(snap: Pick<Snapshot, "employees" | "tasks" | "activities" | "exits" | "today">, doc: Pick<DocumentRow, "id" | "title">, version: number) {
  const joiners = snap.employees.filter((e) => e.role === "joiner" && !exitOf(snap as Snapshot, e.id));
  const inserts: Task[] = [];
  for (const j of joiners) {
    const acked = latestAck(snap.tasks, snap.activities, j.id, doc.id, version - 1);
    if (acked >= 1 && !snap.tasks.some((t) => t.id === ackTaskId(j.id, doc.id, version))) inserts.push(ackTask(j, doc, version, snap.today));
  }
  const superseded = snap.tasks.filter((t) => {
    const a = ackOf(t);
    return a?.doc_id === doc.id && a.version < version && t.status !== "completed" && t.status !== "not_needed";
  });
  return { inserts, superseded };
}

export interface MissingAcks {
  doc_id: string;
  title: string;
  version: number;
  note: string | null;
  published_on: string | null;
  acked: number;
  required: number;
  missing: { employee: Employee; task: Task; daysOpen: number; overdue: boolean }[];
}

/** Per policy (current version): how many acknowledged, and who hasn't — the HR "Missing acknowledgements" panel. */
export function missingAcknowledgements(snap: Pick<Snapshot, "employees" | "tasks" | "activities" | "documents" | "exits" | "today"> & { policy_versions?: PolicyVersion[] }): MissingAcks[] {
  const versions = snap.policy_versions ?? [];
  const joiners = snap.employees.filter((e) => e.role === "joiner" && !exitOf(snap as Snapshot, e.id));
  return snap.documents
    .filter(isPolicy)
    .map((d) => {
      const version = currentVersion(d.id, versions);
      const v = versions.find((x) => x.id === policyVersionId(d.id, version)) ?? null;
      let acked = 0;
      let required = 0;
      const missing: MissingAcks["missing"] = [];
      for (const j of joiners) {
        const list = ackTasks(snap.tasks, snap.activities, j.id, d.id, version).filter((t) => t.status !== "not_needed");
        if (!list.length) continue;
        required++;
        if (list.some((t) => t.status === "completed")) acked++;
        else {
          const task = [...list].sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
          missing.push({ employee: j, task, daysOpen: Math.max(0, diffDays(task.start_date, snap.today)), overdue: task.due_date < snap.today });
        }
      }
      return { doc_id: d.id, title: d.title, version, note: v?.note ?? null, published_on: v?.published_on ?? null, acked, required, missing: missing.sort((a, b) => b.daysOpen - a.daysOpen) };
    })
    .filter((m) => m.required > 0 || m.version > 1);
}
