// Journey generation: pick a template for a joiner and turn its activities into dated, owned tasks.
// Pure functions — used by the seed, the Journey agent and the "Add new joiner" form.
import { addDays } from "./dates";
import type { Employee, JourneyTemplate, MatchRule, MatchRules, OwnerRole, Task, TemplateActivity } from "./types";

const norm = (s: string | undefined) => (s ?? "").trim().toLowerCase();

/** Score of one rule: −1 = no match; otherwise designation counts more than department. */
function ruleScore(r: MatchRule, e: Pick<Employee, "department" | "designation">): number {
  if (r.department && norm(r.department) !== norm(e.department)) return -1;
  if (r.designation && norm(r.designation) !== norm(e.designation)) return -1;
  if (r.designation_contains && !norm(e.designation).includes(norm(r.designation_contains))) return -1;
  return (r.department ? 1 : 0) + (r.designation || r.designation_contains ? 2 : 0);
}

/** Template choice for a joiner: most specific match wins (designation > department > default). */
export function matchTemplate(
  employee: Pick<Employee, "department" | "designation">,
  templates: JourneyTemplate[],
): JourneyTemplate {
  let best: JourneyTemplate | undefined;
  let bestScore = -1;
  for (const t of templates) {
    const { any, ...own } = t.match_rules ?? {};
    const score = any?.length ? Math.max(...any.map((r) => ruleScore(r, employee))) : ruleScore(own, employee);
    if (score < 0) continue;
    if (score > bestScore || (score === bestScore && t.is_default)) {
      best = t;
      bestScore = score;
    }
  }
  const fallback = templates.find((t) => t.is_default);
  if (!best && !fallback) throw new Error("No journey template matches and no default template exists");
  return best ?? fallback!;
}

/** Human-readable match rule, for the templates view. */
export function describeMatch(rules: MatchRules): string {
  const one = (r: MatchRule) =>
    [r.department && `department = ${r.department}`, r.designation && `designation = ${r.designation}`, r.designation_contains && `designation contains “${r.designation_contains}”`].filter(Boolean).join(" and ");
  if (rules.any?.length) return rules.any.map(one).join(" or ");
  return one(rules) || "everyone else (default)";
}

/**
 * A joiner added late (e.g. 3 days before Day 1) can't do pre-joining work in the past: tasks already past due
 * are squeezed into the days that are left (start today, due the day before joining at the latest).
 */
export function fitToToday(tasks: Task[], today: string, joining: string): Task[] {
  const lastPre = addDays(joining, -1) < today ? today : addDays(joining, -1);
  return tasks.map((t) => (t.due_date >= today ? t : { ...t, start_date: today, due_date: t.phase === "pre" ? lastPre : today }));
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
      verify: a.verify ?? "none",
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
    }));
}
