// The demo seed as one JSON payload for the nightly reset (demo_reset() in supabase/migrations/019_demo_reset.sql).
// Built from src/data/seed.ts exactly like supabase/seed.sql (src/data/seedSql.ts): same tables, same rows, same order.
import { SEED_APPROVER } from "./scenarioSeed";
import { buildSeed } from "./seed";

type Row = Record<string, unknown>;

export interface DemoSeed {
  employees: Row[];
  links: { id: string; manager_id: string | null; buddy_id: string | null }[];
  journey_templates: Row[];
  template_activities: Row[];
  tasks: Row[];
  feedback: Row[];
  documents: Row[];
  anon_questions: Row[];
  pulses: Row[];
  pod_members: Row[];
  quiz_attempts: Row[];
  relocations: Row[];
  arrival_checkins: Row[];
  meetings: Row[];
  ai_drafts: Row[];
  cohort_questions: Row[];
  today: string;
  approver: string;
}

export function demoSeed(s = buildSeed()): DemoSeed {
  const rows = <T>(x: T[]) => structuredClone(x) as unknown as Row[];
  return {
    // People reference each other: inserted without links first, then linked (as in seed.sql).
    employees: s.employees.map((e) => ({ ...e, manager_id: null, buddy_id: null })) as unknown as Row[],
    links: s.employees.filter((e) => e.manager_id || e.buddy_id).map((e) => ({ id: e.id, manager_id: e.manager_id ?? null, buddy_id: e.buddy_id ?? null })),
    journey_templates: rows(s.templates),
    template_activities: rows(s.activities),
    tasks: rows(s.tasks),
    feedback: rows(s.feedback),
    documents: rows(s.documents),
    anon_questions: rows(s.anon_questions),
    pulses: rows(s.pulses),
    pod_members: rows(s.pod_members),
    quiz_attempts: rows(s.quiz_attempts),
    relocations: rows(s.relocations),
    arrival_checkins: rows(s.arrival_checkins),
    meetings: rows(s.meetings),
    ai_drafts: rows(s.ai_drafts),
    cohort_questions: rows(s.cohort_questions),
    today: s.today,
    approver: SEED_APPROVER,
  };
}
