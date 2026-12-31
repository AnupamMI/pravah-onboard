// demo_reset() in real Postgres (PGlite, in memory — never the live database): after a day of demo use, the nightly
// reset leaves every demo table exactly as `npm run db:reset` (schema.sql + seed.sql) does, keeps the AI tables and a
// person's own scenario review, and only the service role may run it.
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { demoSeed } from "@/data/seedPayload";
import { testDb } from "@/test/pgHarness";

const DEMO_TABLES = ["employees", "journey_templates", "template_activities", "tasks", "feedback", "documents", "anon_questions", "pulses", "pod_members", "quiz_attempts", "relocations", "arrival_checkins", "app_clock", "nudges", "agent_messages", "exits", "exit_surveys", "issued_documents", "policy_versions", "prejoin_documents", "circle_profiles", "circle_intros", "circle_posts", "circle_reports", "meetings", "app_settings", "ai_drafts", "learning_plans", "past_cohort", "reward_events", "hrms_events", "ai_briefs", "cohort_questions"];
// Columns filled by now() at insert time differ between two loads by design.
const VOLATILE = new Set(["created_at", "updated_at", "at", "reviewed_at"]);

async function dump(db: PGlite) {
  const out: Record<string, unknown[]> = {};
  for (const t of DEMO_TABLES) {
    const { rows } = await db.query<Record<string, unknown>>(`select * from ${t} order by 1`);
    out[t] = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !VOLATILE.has(k))));
  }
  return out;
}

let used: PGlite;
let fresh: PGlite;
beforeAll(async () => {
  [used, fresh] = await Promise.all([testDb(), testDb()]);
  // A day of demo use on `used`.
  await used.exec(`
    insert into employees (id, name, department, designation, role, joining_date, email) values ('emp_live_check', 'Live Check 1', 'Technology', 'Engineer', 'joiner', '2026-12-01', 'live@acevector.example');
    update tasks set status = 'completed', completed_at = now() where employee_id = 'emp_sneha' and status <> 'completed';
    insert into feedback (id, employee_id, author_id, kind, rating, text) values ('fb_live', 'emp_sneha', 'emp_ananya', 'manager_note', 4, 'Live check');
    update app_clock set today = '2027-01-15';
    update app_settings set autopilot = true, updated_by = 'emp_meera', updated_at = now();
    update meetings set status = 'done', done_on = '2026-12-23', request = null where id = 'mt_sneha_check_in_30';
    update meetings set date = '2026-12-30', start_time = '10:00', end_time = '10:30', status = 'postponed' where id = 'mt_sneha_manager_1on1_d49';
    delete from meetings where id = 'mt_aarav_team_intro';
    insert into events (actor, action, entity, entity_id) values ('emp_meera', 'task.verified', 'task', 'x');
    insert into ai_usage (id, day, key, calls) values ('2026-12-30|user:emp_sneha:assistant', '2026-12-30', 'user:emp_sneha:assistant', 2);
    insert into ai_cache (id, feature, value) values ('cache_keep', 'assistant', '{}');
    insert into scenario_bank (id, doc_id, set_no, situation, question, options, answer, status, review_source, reviewed_by) values
      ('s_person', 'doc_leave', 1, 'S', 'Q', '[]', 0, 'rejected', 'person', 'emp_meera'),
      ('s_seed', 'doc_leave', 1, 'S', 'Q', '[]', 0, 'draft', null, null);
  `);
}, 120_000);

describe("demo_reset() (migration 019)", () => {
  it("leaves the demo tables exactly as db:reset does", async () => {
    await used.query("select demo_reset($1::jsonb)", [JSON.stringify(demoSeed())]);
    const [a, b] = await Promise.all([dump(used), dump(fresh)]);
    for (const t of DEMO_TABLES) expect(a[t], t).toEqual(b[t]);
    const { rows } = await used.query<{ action: string }>("select action from events");
    expect(rows.map((r) => r.action)).toEqual(["seed"]);
  });

  it("keeps the AI tables and a person's own review; the rest go back to the seed approval", async () => {
    expect((await used.query("select calls from ai_usage where key = 'user:emp_sneha:assistant'")).rows).toEqual([{ calls: 2 }]);
    expect((await used.query("select id from ai_cache where id = 'cache_keep'")).rows).toHaveLength(1);
    const bank = (await used.query<{ id: string; status: string; review_source: string | null; reviewed_by: string | null }>("select id, status, review_source, reviewed_by from scenario_bank order by id")).rows;
    expect(bank).toEqual([
      { id: "s_person", status: "rejected", review_source: "person", reviewed_by: "emp_meera" },
      { id: "s_seed", status: "approved", review_source: "seed", reviewed_by: "emp_meera" },
    ]);
  });

  it("the events log stays append-only for everything else", async () => {
    await expect(used.exec("delete from events")).rejects.toThrow(/append-only/);
  });

  it("anon and authenticated can't run it", async () => {
    for (const role of ["anon", "authenticated"]) {
      await used.exec(`set role ${role}`);
      await expect(used.query("select demo_reset('{}'::jsonb)")).rejects.toThrow(/permission denied/);
      await used.exec("reset role");
    }
  });

  it("refuses an empty seed (and changes nothing)", async () => {
    await expect(used.query("select demo_reset('{}'::jsonb)")).rejects.toThrow(/seed is missing/);
    expect((await used.query<{ n: number }>("select count(*)::int n from tasks")).rows[0].n).toBe(120);
  });
});
