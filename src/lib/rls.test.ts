// Per-role database security (supabase/auth/020_auth_rls.sql) in real Postgres (PGlite, in memory — never the live
// database): what each signed-in role can and can't read, table by table; anon reads nothing; nobody writes directly.
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { testDb } from "@/test/pgHarness";

const UID = {
  sneha: "00000000-0000-4000-8000-000000000001", // joiner (manager Ananya, buddy Pooja)
  rohan: "00000000-0000-4000-8000-000000000002", // joiner (manager Ananya, buddy Pooja)
  ananya: "00000000-0000-4000-8000-000000000003", // manager of Sneha + Rohan
  pooja: "00000000-0000-4000-8000-000000000004", // buddy of Sneha + Rohan
  meera: "00000000-0000-4000-8000-000000000005", // HR
  rahul: "00000000-0000-4000-8000-000000000006", // manager of Aarav and Priya
  kavya: "00000000-0000-4000-8000-000000000007", // skip-level manager of Ananya's, Rahul's and Vikram's joiners (src/data/skipLevel.ts)
  stranger: "00000000-0000-4000-8000-000000000009", // signed in, but no employee record
};
let db: PGlite;

beforeAll(async () => {
  db = await testDb(["supabase/schema.sql", "supabase/seed.sql", "supabase/auth/020_auth_rls.sql"]);
  await db.exec(`
    update employees set auth_user_id = '${UID.sneha}' where id = 'emp_sneha';
    update employees set auth_user_id = '${UID.rohan}' where id = 'emp_rohan';
    update employees set auth_user_id = '${UID.ananya}' where id = 'emp_ananya';
    update employees set auth_user_id = '${UID.pooja}' where id = 'emp_pooja';
    update employees set auth_user_id = '${UID.meera}' where id = 'emp_meera';
    update employees set auth_user_id = '${UID.rahul}' where id = 'emp_rahul';
    update employees set auth_user_id = '${UID.kavya}' where id = 'emp_kavya';
    insert into nudges (id, employee_id, agent, kind, recipient_role, recipient_id, reason, draft_text) values
      ('n_to_sneha', 'emp_sneha', 'followup', 'reminder', 'joiner', 'emp_sneha', 'overdue:a', 'x'),
      ('n_to_manager_about_sneha', 'emp_sneha', 'followup', 'escalation', 'manager', 'emp_ananya', 'overdue:b', 'x'),
      ('n_to_hr_about_sneha', 'emp_sneha', 'followup', 'escalation', 'hr', 'emp_meera', 'overdue:c', 'x'),
      ('n_to_rohan', 'emp_rohan', 'followup', 'reminder', 'joiner', 'emp_rohan', 'overdue:d', 'x'),
      ('n_to_aarav', 'emp_aarav', 'followup', 'reminder', 'joiner', 'emp_aarav', 'overdue:e', 'x');
    insert into agent_messages (id, run_id, from_agent, to_agent, content) values ('m1', 'r1', 'risk', 'all', '{}');
    -- Feedback about Pooja's buddy joiner Sneha: a buddy note Pooja wrote, and a manager note she must not read.
    insert into feedback (id, employee_id, author_id, kind, rating, text) values
      ('fb_x_pooja_note', 'emp_sneha', 'emp_pooja', 'buddy_note', 4, 'Settling in well'),
      ('fb_x_ananya_note', 'emp_sneha', 'emp_ananya', 'manager_note', 3, 'Behind on training');
    -- Two meetings of Aarav (not Ananya's or Pooja's joiner): one Ananya and Pooja attend, one Sneha attends.
    insert into meetings (id, title, kind, joiner_id, attendee_ids, date, start_time, end_time, location) values
      ('mt_x_aarav_staff', 'Cross-team intro', 'team_intro', 'emp_aarav', array['emp_aarav','emp_ananya','emp_pooja'], '2027-01-05', '10:00', '10:30', 'Room 2'),
      ('mt_x_aarav_sneha', 'Peer intro', 'team_intro', 'emp_aarav', array['emp_aarav','emp_sneha'], '2027-01-06', '10:00', '10:30', 'Room 2'),
      -- A buddy lunch of Pooja's buddy joiner that Pooja isn't in (a stand-in buddy went).
      ('mt_x_sneha_lunch', 'Buddy lunch (stand-in)', 'buddy_lunch', 'emp_sneha', array['emp_sneha','emp_karan'], '2027-01-07', '13:00', '14:00', 'Cafeteria');
    insert into events (actor, action, entity, entity_id) values ('emp_meera', 'task.verified', 'task', 't1');
    insert into issued_documents (id, employee_id, type, ref_no, verification_code, title, body, issued_at, issued_by, issuer, signer) values
      ('emp_sneha__relieving_letter', 'emp_sneha', 'relieving_letter', 'R1', 'V1', 'Relieving letter', 'This letter confirms the relieving.', now(), 'emp_meera', 'AceVector', 'Meera'),
      ('emp_rohan__relieving_letter', 'emp_rohan', 'relieving_letter', 'R2', 'V2', 'Relieving letter', 'This letter confirms the relieving.', now(), 'emp_meera', 'AceVector', 'Meera');
    insert into quiz_attempts (id, task_id, employee_id, questions, total, source, on_date)
      select 'qa_' || e, (select id from tasks where employee_id = e limit 1), e, '[{"answer":1}]', 4, 'bank', '2026-12-20' from unnest(array['emp_sneha','emp_rohan','emp_aarav']) e;
  `);
}, 120_000);

/** Run `sql` as `who` (a signed-in user, or anon) and return the rows. */
async function as<T = Record<string, unknown>>(who: keyof typeof UID | "anon", sql: string): Promise<T[]> {
  await db.exec(who === "anon" ? "set role anon; select set_config('request.jwt.claim.sub', '', false);" : `set role authenticated; select set_config('request.jwt.claim.sub', '${UID[who]}', false);`);
  try {
    return (await db.query<T>(sql)).rows;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}
const ids = async (who: keyof typeof UID, table: string, col = "employee_id") => [...new Set((await as<Record<string, string>>(who, `select ${col} as v from ${table}`)).map((r) => r.v))].sort();
const count = async (who: keyof typeof UID, table: string) => (await as<{ n: number }>(who, `select count(*)::int n from ${table}`))[0].n;
const total = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int n from ${table}`)).rows[0].n;

describe("joiner (Sneha)", () => {
  it("reads only her own tasks, feedback, pulses, quiz attempts and letters", async () => {
    for (const t of ["tasks", "feedback", "pulses", "quiz_attempts", "issued_documents"]) expect(await ids("sneha", t), t).toEqual(["emp_sneha"]);
  });
  it("sees only proposals addressed to her about herself — never ones to her manager or HR about her", async () => {
    expect((await as<{ id: string }>("sneha", "select id from nudges")).map((r) => r.id)).toEqual(["n_to_sneha"]);
  });
  it("sees herself, her manager and buddy, and staff — no other joiner", async () => {
    const people = await ids("sneha", "employees", "id");
    expect(people).toEqual(expect.arrayContaining(["emp_sneha", "emp_ananya", "emp_pooja", "emp_meera"]));
    for (const other of ["emp_rohan", "emp_aarav", "emp_priya", "emp_kabir"]) expect(people).not.toContain(other);
  });
  it("can't read agent messages or the activity log directly", async () => {
    expect(await count("sneha", "agent_messages")).toBe(0);
    expect(await count("sneha", "events")).toBe(0);
  });
  it("can't read knowledge-check answers or anyone's auth id", async () => {
    await expect(as("sneha", "select questions from quiz_attempts")).rejects.toThrow(/permission denied/);
    await expect(as("sneha", "select answers from quiz_attempts")).rejects.toThrow(/permission denied/);
    await expect(as("sneha", "select auth_user_id from employees")).rejects.toThrow(/permission denied/);
  });
});

const meetingIds = async (who: keyof typeof UID) => (await as<{ id: string }>(who, "select id from meetings")).map((r) => r.id);
const attended = async (emp: string) => (await db.query<{ id: string }>("select id from meetings where $1 = any (attendee_ids)", [emp])).rows.map((r) => r.id).sort();
const ofJoiners = async (...emps: string[]) => (await db.query<{ id: string }>("select id from meetings where joiner_id = any ($1)", [emps])).rows.map((r) => r.id);

describe("meetings", () => {
  it("a joiner reads exactly the meetings she attends — her own, plus another joiner's she is invited to", async () => {
    const mine = (await meetingIds("sneha")).sort();
    expect(mine).toEqual(await attended("emp_sneha"));
    expect(mine).toContain("mt_x_aarav_sneha");
    expect(mine).toEqual(expect.arrayContaining(await ofJoiners("emp_sneha")));
    expect(mine.filter((id) => id.startsWith("mt_rohan_") || id.startsWith("mt_aarav_"))).toEqual([]);
  });
  it("a manager reads her joiners' meetings plus the ones she attends — not other joiners' otherwise", async () => {
    const want = [...new Set([...(await ofJoiners("emp_sneha", "emp_rohan", "emp_ananya")), ...(await attended("emp_ananya"))])].sort();
    const got = (await meetingIds("ananya")).sort();
    expect(got).toEqual(want);
    expect(got).toContain("mt_x_aarav_staff");
    expect(got).not.toContain("mt_x_aarav_sneha");
    expect(got.some((id) => id.startsWith("mt_aarav_") || id.startsWith("mt_priya_") || id.startsWith("mt_kabir_"))).toBe(false);
  });
  it("a buddy reads the meetings she attends plus her buddy joiners' buddy lunches — nothing else of theirs", async () => {
    const lunches = (await db.query<{ id: string }>("select id from meetings where kind = 'buddy_lunch' and joiner_id in ('emp_sneha', 'emp_rohan')")).rows.map((r) => r.id);
    const want = [...new Set([...(await attended("emp_pooja")), ...lunches])].sort();
    const got = (await meetingIds("pooja")).sort();
    expect(got).toEqual(want);
    expect(got).toContain("mt_x_aarav_staff"); // she attends it
    expect(got).toContain("mt_x_sneha_lunch"); // her buddy joiner's lunch, even without her
    expect(got).not.toContain("mt_x_aarav_sneha");
  });
  it("a buddy never reads her joiners' manager 1:1s or HR check-ins, nor another buddy's joiner's lunch", async () => {
    const kinds = await as<{ kind: string; joiner_id: string; attends: boolean }>("pooja", "select kind, joiner_id, 'emp_pooja' = any (attendee_ids) as attends from meetings");
    for (const k of kinds) expect(k.attends || k.kind === "buddy_lunch", `${k.kind} of ${k.joiner_id}`).toBe(true);
    expect(kinds.some((k) => ["manager_1on1", "check_in_30", "check_in_60", "check_in_90", "hr_session"].includes(k.kind) && !k.attends)).toBe(false);
    expect(kinds.some((k) => k.joiner_id === "emp_aarav" && k.kind === "buddy_lunch")).toBe(false); // Aarav's buddy is Karan
  });
  it("HR reads every meeting; a signed-in stranger none; anon is refused", async () => {
    expect(await count("meera", "meetings")).toBe(await total("meetings"));
    expect(await total("meetings")).toBeGreaterThan(60);
    expect(await count("stranger", "meetings")).toBe(0);
    await expect(as("anon", "select * from meetings")).rejects.toThrow(/permission denied/);
  });
  it("nobody moves a meeting directly — only the server's decide_reschedule / meeting_write", async () => {
    await expect(as("ananya", "update meetings set date = '2027-02-01'")).rejects.toThrow(/permission denied/);
    await expect(as("meera", "delete from meetings")).rejects.toThrow(/permission denied/);
    await expect(as("ananya", "select meeting_write('mt_sneha_check_in_30', '{}'::jsonb, '{}'::jsonb, '{}'::jsonb)")).rejects.toThrow(/permission denied/);
  });
});

describe("manager (Ananya)", () => {
  it("reads her joiners' rows only (Sneha and Rohan, not Aarav)", async () => {
    for (const t of ["feedback", "pulses", "quiz_attempts", "nudges"]) {
      const v = await ids("ananya", t);
      expect(v, t).not.toContain("emp_aarav");
      expect(v, t).not.toContain("emp_priya");
    }
    const tasks = await ids("ananya", "tasks");
    expect(tasks).toEqual(expect.arrayContaining(["emp_sneha", "emp_rohan"]));
    expect(tasks.every((e) => ["emp_sneha", "emp_rohan"].includes(e) || e === "emp_ananya")).toBe(true);
    expect((await as<{ id: string }>("ananya", "select id from nudges order by id")).map((r) => r.id)).toEqual(["n_to_hr_about_sneha", "n_to_manager_about_sneha", "n_to_rohan", "n_to_sneha"]);
  });
  it("sees her joiners in the directory but not other managers' joiners", async () => {
    const people = await ids("ananya", "employees", "id");
    expect(people).toEqual(expect.arrayContaining(["emp_sneha", "emp_rohan"]));
    expect(people).not.toContain("emp_aarav");
  });
  it("reads no letters of her joiners (joiner + HR only) and no agent messages directly", async () => {
    expect(await count("ananya", "issued_documents")).toBe(0);
    expect(await count("ananya", "agent_messages")).toBe(0);
  });
});

describe("buddy (Pooja)", () => {
  it("never reads her buddy joiners' pulses (joiner own, manager their joiners, HR all)", async () => {
    expect(await count("pooja", "pulses")).toBe(0);
    expect(await ids("ananya", "pulses")).toEqual(expect.arrayContaining(["emp_sneha"]));
    expect(await ids("sneha", "pulses")).toEqual(["emp_sneha"]);
    expect(await count("meera", "pulses")).toBe(await total("pulses"));
  });
  it("reads only the buddy notes she wrote, and no knowledge-check attempts (same rule as /api/state)", async () => {
    expect(await total("quiz_attempts")).toBeGreaterThan(0);
    expect(await count("pooja", "quiz_attempts")).toBe(0);
    const fb = await as<{ id: string; kind: string; author_id: string }>("pooja", "select id, kind, author_id from feedback order by id");
    expect(fb.map((f) => f.id)).toEqual(["fb_x_pooja_note"]);
    // The others are unchanged: Ananya still reads her joiner's feedback (both notes) and attempts; Sneha her own.
    const ananya = (await as<{ id: string }>("ananya", "select id from feedback")).map((r) => r.id);
    expect(ananya).toEqual(expect.arrayContaining(["fb_x_pooja_note", "fb_x_ananya_note"]));
    expect(await ids("ananya", "quiz_attempts")).toEqual(expect.arrayContaining(["emp_sneha"]));
    expect((await as<{ id: string }>("sneha", "select id from feedback")).map((r) => r.id)).toEqual(expect.arrayContaining(["fb_x_pooja_note", "fb_x_ananya_note"]));
  });
  it("reads her buddy joiners' tasks, and no proposals", async () => {
    const tasks = await as<{ employee_id: string; owner_id: string | null }>("pooja", "select employee_id, owner_id from tasks");
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.every((t) => ["emp_sneha", "emp_rohan"].includes(t.employee_id) || t.owner_id === "emp_pooja")).toBe(true);
    expect(await count("pooja", "nudges")).toBe(0);
  });
});

describe("HR (Meera)", () => {
  it("reads everything in the readable tables", async () => {
    for (const t of ["tasks", "feedback", "pulses", "nudges", "agent_messages", "events", "issued_documents", "employees", "quiz_attempts", "meetings"]) expect(await count("meera", t), t).toBe(await total(t));
  });
});

describe("everyone", () => {
  const SERVER_ONLY = ["quiz_cache", "scenario_bank", "anon_questions", "ai_usage", "ai_cache", "ai_calls", "pod_members", "exits", "exit_surveys", "relocations", "arrival_checkins", "policy_versions", "prejoin_documents", "circle_profiles", "circle_intros", "circle_posts", "circle_reports"];
  it.each(SERVER_ONLY)("%s stays server-only, even for HR", async (t) => {
    await expect(as("meera", `select * from ${t}`)).rejects.toThrow(/permission denied/);
  });
  it("anon reads nothing at all", async () => {
    for (const t of ["employees", "tasks", "feedback", "nudges", "events", "documents", "app_clock", "pulses", "journey_templates", "meetings", "app_settings"]) {
      await expect(as("anon", `select * from ${t}`), t).rejects.toThrow(/permission denied/);
    }
  });
  it("every table in the schema has RLS on, anon holds no privilege on any of them, and no signed-in role can write directly", async () => {
    const tables = (await db.query<{ t: string; rls: boolean }>("select c.relname t, c.relrowsecurity rls from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 1")).rows;
    expect(tables.length).toBeGreaterThanOrEqual(40);
    expect(tables.filter((r) => !r.rls).map((r) => r.t)).toEqual([]);
    const grants = (await db.query<{ t: string; who: string; p: string }>("select table_name t, grantee who, privilege_type p from information_schema.role_table_grants where table_schema = 'public' and (grantee = 'anon' or (grantee = 'authenticated' and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')))")).rows;
    expect(grants).toEqual([]);
  });
  it("a signed-in user with no employee record reads nothing", async () => {
    for (const t of ["employees", "tasks", "documents", "app_clock", "journey_templates"]) expect(await count("stranger", t), t).toBe(0);
  });
  it("shared reference data is readable by every signed-in person", async () => {
    for (const t of ["documents", "journey_templates", "template_activities", "app_clock"]) expect(await count("sneha", t), t).toBe(await total(t));
  });
  it("nobody writes directly: writes go through the server (service role)", async () => {
    await expect(as("meera", "update tasks set status = 'completed'")).rejects.toThrow(/permission denied/);
    await expect(as("sneha", "insert into feedback (id, employee_id, author_id, kind, rating, text) values ('f', 'emp_sneha', 'emp_sneha', 'manager_note', 5, 'x')")).rejects.toThrow(/permission denied/);
    await expect(as("ananya", "delete from nudges")).rejects.toThrow(/permission denied/);
  });
});

// HR's Autopilot switch (migration 024): readable by every signed-in person; written only by the server (service role)
// after its HR check — never directly, not even by HR.
describe("app_settings (Autopilot switch)", () => {
  it("every signed-in role reads the one row; a signed-in user without an employee reads nothing", async () => {
    for (const who of ["sneha", "ananya", "pooja", "meera"] as const) expect(await as<{ autopilot: boolean }>(who, "select autopilot from app_settings"), who).toEqual([{ autopilot: false }]);
    expect(await count("stranger", "app_settings")).toBe(0);
  });
  it("nobody switches it directly — not even HR (the server does, after checking the session is HR)", async () => {
    for (const who of ["sneha", "ananya", "pooja", "meera"] as const) {
      await expect(as(who, "update app_settings set autopilot = true"), who).rejects.toThrow(/permission denied/);
      await expect(as(who, "insert into app_settings (id, autopilot) values (2, true)"), who).rejects.toThrow(/permission denied/);
    }
    expect((await db.query<{ autopilot: boolean }>("select autopilot from app_settings")).rows).toEqual([{ autopilot: false }]);
  });
});

// The rollback in docs/SECURITY.md › "Switching on real login" must really bring the demo's reads back — run the SQL
// exactly as the document prints it, on a fresh database with the migration applied.
// Migration 030: the reason a person gave for saying no (nudges.reject_reason) and the probability log
// (reward_events.options / propensity / window_end) follow their tables' rules — readable by whoever may read the
// proposal or the rewards, written only by the server (service role, through decide_nudge / _nudge_patch).
describe("migration 030: rejection reasons and the probability log", () => {
  beforeAll(async () => {
    await db.exec(`
      update nudges set status = 'dismissed', reject_reason = 'person_unavailable' where id in ('n_to_sneha', 'n_to_manager_about_sneha', 'n_to_aarav');
      insert into reward_events (id, kind, decision, arm, joiner_id, reward, reason, on_date, options, propensity, window_end) values
        ('ch_030', 'choice', 'reminder_tone', 'friendly', 'emp_sneha', 0, 'chosen', '2026-12-23', '[{"arm":"friendly","p":0.996},{"arm":"firm","p":0.004}]', 0.996, '2026-12-28');
    `);
  });
  const reasons = async (who: keyof typeof UID) => (await as<{ id: string; reject_reason: string | null }>(who, "select id, reject_reason from nudges where reject_reason is not null order by id")).map((r) => `${r.id}:${r.reject_reason}`);

  it("the reason is readable exactly where the proposal is: the joiner hers, the manager her joiners', HR all, the buddy none", async () => {
    expect(await reasons("sneha")).toEqual(["n_to_sneha:person_unavailable"]);
    expect(await reasons("ananya")).toEqual(["n_to_manager_about_sneha:person_unavailable", "n_to_sneha:person_unavailable"]);
    expect(await reasons("rahul")).toEqual(["n_to_aarav:person_unavailable"]);
    expect(await reasons("meera")).toEqual(["n_to_aarav:person_unavailable", "n_to_manager_about_sneha:person_unavailable", "n_to_sneha:person_unavailable"]);
    expect(await reasons("pooja")).toEqual([]);
    expect(await reasons("stranger")).toEqual([]);
    await expect(as("anon", "select reject_reason from nudges")).rejects.toThrow(/permission denied/);
  });
  it("the probability log is HR-only, like the rewards", async () => {
    const log = "select id, options, propensity, window_end from reward_events where kind = 'choice' and propensity is not null";
    expect((await as<{ id: string; propensity: string }>("meera", log)).map((r) => [r.id, Number(r.propensity)])).toEqual([["ch_030", 0.996]]);
    for (const who of ["sneha", "ananya", "pooja", "kavya", "stranger"] as const) expect(await as(who, log), who).toEqual([]);
    await expect(as("anon", log)).rejects.toThrow(/permission denied/);
  });
  it("nobody writes either directly — not even HR; the server does (decide_nudge and _nudge_patch are service-role only)", async () => {
    await expect(as("meera", "update nudges set reject_reason = 'wrong_recommendation' where id = 'n_to_sneha'")).rejects.toThrow(/permission denied/);
    await expect(as("ananya", "update nudges set reject_reason = 'other' where id = 'n_to_manager_about_sneha'")).rejects.toThrow(/permission denied/);
    await expect(as("meera", "update reward_events set propensity = 1 where id = 'ch_030'")).rejects.toThrow(/permission denied/);
    await expect(as("meera", "insert into reward_events (id, kind, decision, arm, joiner_id, reward, reason, on_date, propensity) values ('x', 'choice', 'at_risk', 'buddy_checkin', 'emp_sneha', 0, 'r', '2026-12-23', 1)")).rejects.toThrow(/permission denied/);
    for (const who of ["meera", "ananya", "sneha"] as const) {
      await expect(as(who, "select decide_nudge('n_to_rohan', 'proposed', '{\"status\":\"dismissed\",\"reject_reason\":\"other\"}'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, null)"), who).rejects.toThrow(/permission denied/);
      await expect(as(who, "select _nudge_patch('n_to_rohan', '{\"reject_reason\":\"other\"}'::jsonb)"), who).rejects.toThrow(/permission denied/);
    }
    expect((await db.query<{ r: string | null }>("select reject_reason r from nudges where id = 'n_to_rohan'")).rows[0].r).toBeNull();
    // The server can: service_role holds execute on both (in Supabase it also bypasses RLS and owns the table grants;
    // the harness plays the server as the owner role, as in the other tests).
    const can = async (fn: string) => (await db.query<{ ok: boolean }>(`select has_function_privilege('service_role', '${fn}', 'execute') ok`)).rows[0].ok;
    expect(await can("decide_nudge(text, text, jsonb, jsonb, jsonb, jsonb, text)")).toBe(true);
    expect(await can("_nudge_patch(text, jsonb)")).toBe(true);
    await db.query("select decide_nudge('n_to_rohan', 'proposed', '{\"status\":\"dismissed\",\"reject_reason\":\"already_handled\"}'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, null)");
    expect((await db.query<{ r: string }>("select reject_reason r from nudges where id = 'n_to_rohan'")).rows[0].r).toBe("already_handled");
  });
});

describe("rollback SQL from docs/SECURITY.md", () => {
  it("restores the demo's anon reads on every demo table, but never the auth_user_id column", async () => {
    const doc = readFileSync("docs/SECURITY.md", "utf8");
    const sql = doc.slice(doc.indexOf("### Rollback")).match(/```sql\n([\s\S]*?)```/)![1];
    const fresh = await testDb(["supabase/schema.sql", "supabase/seed.sql", "supabase/auth/020_auth_rls.sql"]);
    const anon = async (q: string) => {
      await fresh.exec("reset role; set role anon;");
      try {
        return (await fresh.query<Record<string, unknown>>(q)).rows;
      } finally {
        await fresh.exec("reset role;");
      }
    };
    await expect(anon("select id from tasks")).rejects.toThrow(/permission denied/); // the migration closed it
    await fresh.exec(sql);
    for (const t of ["journey_templates", "template_activities", "tasks", "feedback", "documents", "app_clock", "pulses", "meetings", "app_settings", "ai_drafts", "past_cohort"]) expect((await anon(`select * from ${t}`)).length, t).toBeGreaterThan(0);
    for (const t of ["learning_plans", "reward_events"]) await expect(anon(`select * from ${t}`), t).resolves.toBeDefined(); // readable (empty in the seed)
    // Migration 029's tables were never browser-readable in the demo, and stay closed after the rollback.
    for (const t of ["hrms_events", "ai_briefs", "cohort_questions", "doc_summaries"]) await expect(anon(`select * from ${t}`), t).rejects.toThrow(/permission denied/);
    for (const t of ["nudges", "agent_messages", "events"]) await expect(anon(`select * from ${t}`), t).resolves.toBeDefined(); // readable (empty in the seed)
    expect((await anon("select id, name, role from employees")).length).toBeGreaterThan(5);
    await expect(anon("select auth_user_id from employees")).rejects.toThrow(/permission denied/);
    await expect(anon("insert into app_clock (today) values ('2027-01-01')")).rejects.toThrow(/permission denied/);
  });
});

// Tables from migrations 025–029 (section 5 of supabase/auth/020_auth_rls.sql).
describe("tables from migrations 025–029", () => {
  beforeAll(async () => {
    await db.exec(`
      update ai_drafts set status = 'draft' where joiner_id in ('emp_sneha', 'emp_rohan', 'emp_aarav');
      update ai_drafts set status = 'sent' where id in ('drf_emp_sneha__welcome_email', 'drf_emp_rohan__welcome_email');
      update ai_drafts set status = 'approved' where id = 'drf_emp_sneha__kra';
      insert into learning_plans (id, joiner_id, doc_id, topics, questions, generated_by) values
        ('lp_emp_sneha', 'emp_sneha', 'doc_x', '[]', '[{"q":"?","answer":2}]', 'rules'),
        ('lp_emp_rohan', 'emp_rohan', 'doc_x', '[]', '[{"q":"?","answer":2}]', 'rules'),
        ('lp_emp_aarav', 'emp_aarav', 'doc_x', '[]', '[{"q":"?","answer":2}]', 'rules');
      insert into reward_events (id, kind, decision, arm, joiner_id, reward, reason, on_date) values
        ('rw_x', 'reward', 'at_risk', 'buddy', 'emp_sneha', 1, 'done in time', '2026-12-20');
      insert into hrms_events (id, platform, payload, status, joiner_id, simulated) values ('hrms_x', 'keka', '{}', 'done', null, true);
      insert into ai_briefs (id, kind, subject_id, content, source, on_date) values
        ('mb_emp_sneha_2026-12-23', 'morning', 'emp_sneha', '{}', 'rules', '2026-12-23'),
        ('mb_emp_ananya_2026-12-23', 'morning', 'emp_ananya', '{}', 'rules', '2026-12-23'),
        ('mb_emp_meera_2026-12-23', 'morning', 'emp_meera', '{}', 'rules', '2026-12-23'),
        ('skl_emp_sneha', 'skip_level', 'emp_sneha', '{}', 'rules', '2026-12-23'),
        ('skl_emp_aarav', 'skip_level', 'emp_aarav', '{}', 'rules', '2026-12-23'),
        ('cq_ceo_2027_01_07', 'cohort_themes', 'ceo_2027_01_07', '{}', 'rules', '2026-12-23');
      insert into doc_summaries (id, doc_id, version, summary, source) values ('doc_business@v1', 'doc_business', 1, 'What we do.', 'rules');
    `);
  });
  const rowIds = async (who: keyof typeof UID, table: string) => (await as<{ id: string }>(who, `select id from ${table} order by id`)).map((r) => r.id);
  const NEW = ["ai_drafts", "learning_plans", "past_cohort", "reward_events", "hrms_events", "ai_briefs", "cohort_questions", "doc_summaries"];

  it("pre-joining drafts: the joiner only what has reached her (welcome sent, KRAs approved); the manager and HR all; the buddy none", async () => {
    expect(await rowIds("sneha", "ai_drafts")).toEqual(["drf_emp_sneha__kra", "drf_emp_sneha__welcome_email"]);
    expect(await rowIds("rohan", "ai_drafts")).toEqual(["drf_emp_rohan__welcome_email"]);
    expect(await ids("ananya", "ai_drafts", "joiner_id")).toEqual(["emp_rohan", "emp_sneha"]);
    expect(await count("ananya", "ai_drafts")).toBe(await (async () => (await db.query<{ n: number }>("select count(*)::int n from ai_drafts where joiner_id in ('emp_sneha','emp_rohan')")).rows[0].n)());
    expect(await count("pooja", "ai_drafts")).toBe(0);
    expect(await count("meera", "ai_drafts")).toBe(await total("ai_drafts"));
  });
  it("learning plans: the joiner, her manager and HR — never the check's answers, never the buddy", async () => {
    expect(await ids("sneha", "learning_plans", "joiner_id")).toEqual(["emp_sneha"]);
    expect(await ids("ananya", "learning_plans", "joiner_id")).toEqual(["emp_rohan", "emp_sneha"]);
    expect(await count("pooja", "learning_plans")).toBe(0);
    expect(await count("meera", "learning_plans")).toBe(3);
    await expect(as("sneha", "select questions from learning_plans")).rejects.toThrow(/permission denied/);
    await expect(as("meera", "select review from learning_plans")).rejects.toThrow(/permission denied/);
  });
  it("past-cohort scores, outcome-learning rewards and HRMS events: HR only", async () => {
    expect(await total("past_cohort")).toBeGreaterThan(10);
    for (const t of ["past_cohort", "reward_events", "hrms_events"]) {
      for (const who of ["sneha", "ananya", "pooja", "kavya", "stranger"] as const) expect(await count(who, t), `${who} ${t}`).toBe(0);
      expect(await count("meera", t), t).toBe(await total(t));
    }
  });
  it("CEO cohort questions stay anonymous: no person column at all, and only HR reads them", async () => {
    const cols = (await db.query<{ c: string }>("select column_name c from information_schema.columns where table_name = 'cohort_questions' order by 1")).rows.map((r) => r.c);
    expect(cols).toEqual(["created_at", "id", "on_date", "question", "session_id"]);
    expect(await total("cohort_questions")).toBe(9);
    for (const who of ["sneha", "rohan", "ananya", "pooja", "kavya"] as const) expect(await count(who, "cohort_questions"), who).toBe(0);
    expect(await count("meera", "cohort_questions")).toBe(9);
  });
  it("skip-level talking points: only the joiner's skip-level manager and HR — not the joiner, not her direct manager", async () => {
    expect(await rowIds("kavya", "ai_briefs")).toEqual(["skl_emp_aarav", "skl_emp_sneha"]); // Rahul → Kavya, Ananya → Kavya
    expect((await rowIds("sneha", "ai_briefs")).filter((id) => id.startsWith("skl_"))).toEqual([]);
    expect((await rowIds("ananya", "ai_briefs")).filter((id) => id.startsWith("skl_"))).toEqual([]);
    expect((await rowIds("rahul", "ai_briefs")).filter((id) => id.startsWith("skl_"))).toEqual([]); // Aarav's direct manager
    expect((await rowIds("pooja", "ai_briefs")).filter((id) => id.startsWith("skl_"))).toEqual([]);
    expect((await rowIds("meera", "ai_briefs")).filter((id) => id.startsWith("skl_"))).toEqual(["skl_emp_aarav", "skl_emp_sneha"]);
  });
  it("the SQL skip-level helper matches the app's org chart (src/data/skipLevel.ts) for every employee", async () => {
    const { skipLevelOf } = await import("@/data/skipLevel");
    const rows = (await db.query<{ id: string; manager_id: string | null; skip: string | null }>("select id, manager_id, app_skip_level_of(id) skip from employees")).rows;
    expect(rows.length).toBeGreaterThan(10);
    for (const r of rows) expect(r.skip, r.id).toBe(skipLevelOf(r));
  });
  it("morning briefs: each person only their own; the cohort's themes HR only", async () => {
    expect(await rowIds("sneha", "ai_briefs")).toEqual(["mb_emp_sneha_2026-12-23"]);
    expect(await rowIds("ananya", "ai_briefs")).toEqual(["mb_emp_ananya_2026-12-23"]);
    expect(await rowIds("meera", "ai_briefs")).toEqual(["cq_ceo_2027_01_07", "mb_emp_meera_2026-12-23", "skl_emp_aarav", "skl_emp_sneha"]);
    expect(await count("stranger", "ai_briefs")).toBe(0);
  });
  it("document summaries: every signed-in person, like documents", async () => {
    for (const who of ["sneha", "ananya", "pooja", "meera"] as const) expect(await count(who, "doc_summaries"), who).toBe(1);
    expect(await count("stranger", "doc_summaries")).toBe(0);
  });
  it.each(NEW)("%s: anon reads nothing", async (t) => {
    await expect(as("anon", `select * from ${t}`)).rejects.toThrow(/permission denied/);
  });
  it.each(NEW)("%s: nobody writes directly, not even HR", async (t) => {
    for (const who of ["sneha", "ananya", "meera"] as const) {
      await expect(as(who, `delete from ${t}`), `${who} delete`).rejects.toThrow(/permission denied/);
      await expect(as(who, `update ${t} set id = id`), `${who} update`).rejects.toThrow(/permission denied/);
    }
  });
  it("a joiner can't post an anonymous question straight into the table (only the server, which stores no name)", async () => {
    await expect(as("sneha", "insert into cohort_questions (id, session_id, question, on_date) values ('cq_x', 'ceo_2027_01_07', 'A question here?', '2026-12-23')")).rejects.toThrow(/permission denied/);
  });
});
