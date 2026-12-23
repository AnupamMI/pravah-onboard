// Journey generation: pick a template for a joiner and turn its activities into dated, owned tasks.
// Pure functions — used by the seed, the Journey agent and the "Add new joiner" form.
import { addDays } from "./dates";
import type { Employee, JourneyTemplate, OwnerRole, Task, TemplateActivity } from "./types";

const norm = (s: string | undefined) => (s ?? "").trim().toLowerCase();

/** Most specific match wins: department + designation > department > default. */
export function matchTemplate(
  employee: Pick<Employee, "department" | "designation">,
  templates: JourneyTemplate[],
): JourneyTemplate {
  let best: JourneyTemplate | undefined;
  let bestScore = -1;
  for (const t of templates) {
    const r = t.match_rules ?? {};
    if (r.department && norm(r.department) !== norm(employee.department)) continue;
    if (r.designation && norm(r.designation) !== norm(employee.designation)) continue;
    const score = (r.department ? 1 : 0) + (r.designation ? 2 : 0);
    if (score > bestScore || (score === bestScore && t.is_default)) {
      best = t;
      bestScore = score;
    }
  }
  const fallback = templates.find((t) => t.is_default);
  if (!best && !fallback) throw new Error("No journey template matches and no default template exists");
  return best ?? fallback!;
}

/** Who owns a task for this joiner. IT has no employee record: it is a queue (owner_id = null). */
export function resolveOwner(role: OwnerRole, joiner: Employee, hrPartnerId: string): string | null {
  switch (role) {
    case "joiner":
      return joiner.id;
    case "manager":
      return joiner.manager_id;
    case "buddy":
      return joiner.buddy_id;
    case "hr":
      return hrPartnerId;
    case "it":
      return null;
  }
}

export function generateTasks(
  joiner: Employee,
  activities: TemplateActivity[],
  hrPartnerId: string,
): Task[] {
  if (!joiner.joining_date) throw new Error(`${joiner.name} has no joining date`);
  const joining = joiner.joining_date;
  return [...activities]
    .sort((a, b) => a.seq - b.seq)
    .map((a) => ({
      id: `${joiner.id}__${a.id.split("__")[1] ?? a.id}`,
      employee_id: joiner.id,
      activity_id: a.id,
      title: a.title,
      phase: a.phase,
      owner_role: a.owner_role,
      owner_id: resolveOwner(a.owner_role, joiner, hrPartnerId),
      mandatory: a.mandatory,
      tags: a.tags,
      start_date: addDays(joining, a.start_day),
      due_date: addDays(joining, a.end_day),
      status: "not_started" as const,
      completed_at: null,
      updated_by: null,
      origin: "template" as const,
    }));
}
