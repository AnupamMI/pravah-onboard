// Applying an APPROVED plan change to a joiner's tasks. Pure: returns the new rows and the patches.
import type { PlanChange, Task } from "./types";

export interface PlanApplication {
  inserts: Task[];
  updates: { id: string; patch: Partial<Task>; before: Partial<Task> }[];
}

export function applyPlanChanges(changes: PlanChange[], tasks: Task[], actorId: string, today: string, agentLabel = "Journey agent"): PlanApplication {
  const out: PlanApplication = { inserts: [], updates: [] };
  for (const c of changes) {
    if (c.op === "add") {
      if (tasks.some((t) => t.id === c.task.id)) continue; // already applied
      out.inserts.push({
        ...c.task,
        employee_id: c.task.id.split("__")[0],
        activity_id: null,
        status: "not_started",
        completed_at: null,
        updated_by: actorId,
        origin: "agent_plan_change",
        adapted_note: `Added by the ${agentLabel}: ${c.why}`,
        adapted_on: today,
        adapted_prev: null,
        // A check-in with the buddy / manager is confirmed by them, like the other meetings.
        verify: c.task.owner_role === "buddy" || c.task.owner_role === "manager" ? "confirm" : "none",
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
      });
    } else if (c.op === "reschedule") {
      // (A "meeting" change moves the meeting itself — src/lib/server/approvals.ts — not a task.)
      const t = tasks.find((x) => x.id === c.task_id);
      if (!t || t.status === "completed") continue;
      out.updates.push({
        id: t.id,
        before: { start_date: t.start_date, due_date: t.due_date, origin: t.origin },
        patch: {
          start_date: c.to.start_date,
          due_date: c.to.due_date,
          origin: "agent_plan_change",
          adapted_note: `Moved by the ${agentLabel} (was due ${c.from.due_date}): ${c.why}`,
          adapted_on: today,
          adapted_prev: { start_date: t.start_date, due_date: t.due_date },
          updated_by: actorId,
        },
      });
    }
  }
  return out;
}
