// The five seeded joiners are past pre-joining: their pack is seeded as rules-written drafts ("written by rules
// (demo seed)") so it can be viewed — deterministic, and no LLM call on reset. Welcome email sent, manager brief and
// success measures approved by the manager, KRAs approved by the manager and confirmed by the joiner once their KRA
// task is done.
import { addDays } from "@/lib/dates";
import { draftId, packFacts, rulesDraft, type AiDraft, type DraftKind } from "@/lib/prejoinPack";
import type { Employee, Meeting, Task } from "@/lib/types";

const SEEDED_KINDS: DraftKind[] = ["welcome_email", "manager_brief", "success_measures", "kra"];

export function seedDrafts(employees: Employee[], tasks: Task[], meetings: Meeting[]): AiDraft[] {
  const out: AiDraft[] = [];
  for (const j of employees.filter((e) => e.role === "joiner" && e.joining_date)) {
    const at = (days: number) => `${addDays(j.joining_date!, days)}T05:00:00.000Z`;
    const f = packFacts(j, employees, tasks, meetings, addDays(j.joining_date!, -10));
    const hr = employees.find((e) => e.role === "hr")!;
    const measures = rulesDraft("success_measures", f);
    const kraTask = tasks.find((t) => t.id === `${j.id}__kra`);
    const confirmed = kraTask?.status === "completed";
    for (const kind of SEEDED_KINDS) {
      const by = kind === "welcome_email" ? hr.id : j.manager_id;
      out.push({
        id: draftId(j.id, kind),
        joiner_id: j.id,
        kind,
        content: kind === "kra" ? rulesDraft("kra", f, measures, true) : rulesDraft(kind, f),
        status: kind === "welcome_email" ? "sent" : "approved",
        generated_by: "rules",
        model: null,
        seeded: true,
        data: null,
        approved_by: by,
        approved_at: at(kind === "kra" ? 13 : -6),
        confirmed_by: kind === "kra" && confirmed ? j.id : null,
        confirmed_at: kind === "kra" && confirmed ? at(16) : null,
        created_at: at(-8),
        updated_at: at(kind === "kra" ? 13 : -6),
      });
    }
  }
  return out;
}
