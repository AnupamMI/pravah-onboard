// The meetings SQL (migrations 021–022) in real Postgres (PGlite, in memory — never the live database): the seed loads,
// a stale write is refused (P0409), approving a reschedule moves the meeting and closes the proposal in ONE
// transaction (or neither), the anon key can read but never write, and the nightly reset restores every meeting.
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { buildSeed } from "@/data/seed";
import { demoSeed } from "@/data/seedPayload";
import { testDb } from "@/test/pgHarness";

let db: PGlite;
beforeAll(async () => {
  db = await testDb();
}, 120_000);

const slot = (id: string) => db.query<{ date: string; start_time: string; status: string; request: unknown }>("select to_char(date, 'YYYY-MM-DD') as date, start_time, status, request from meetings where id = $1", [id]).then((r) => r.rows[0]);
// The harness's service_role lacks Supabase's default table grants, so calls run as the owner; the grants the server
// needs (each function AND the helpers it calls) are checked on their own below.
const asService = <T>(fn: () => Promise<T>) => fn();

describe("meetings (migration 021)", () => {
  it("seed.sql loads every seeded meeting", async () => {
    const { rows } = await db.query<{ n: number }>("select count(*)::int as n from meetings");
    expect(rows[0].n).toBe(buildSeed().meetings.length);
  });

  it("meeting_write refuses a stale expectation (P0409) and applies a fresh one with its event", async () => {
    const expected = { date: "2027-01-11", start: "15:00", end: "15:30", status: "scheduled" };
    const request = { slot: { date: "2026-12-30", start: "10:00", end: "10:30" }, reason: "Client", by: "emp_ananya", on: "2026-12-23" };
    const event = { actor: "emp_ananya", action: "meeting.postpone_requested", entity: "meeting", entity_id: "mt_sneha_manager_1on1_d49" };
    await expect(asService(() => db.query("select meeting_write($1, $2::jsonb, $3::jsonb, $4::jsonb)", ["mt_sneha_manager_1on1_d49", JSON.stringify({ ...expected, start: "16:00" }), JSON.stringify({ request }), JSON.stringify(event)]))).rejects.toMatchObject({ code: "P0409" });
    expect((await slot("mt_sneha_manager_1on1_d49")).request).toBeNull();
    await asService(() => db.query("select meeting_write($1, $2::jsonb, $3::jsonb, $4::jsonb)", ["mt_sneha_manager_1on1_d49", JSON.stringify(expected), JSON.stringify({ request }), JSON.stringify(event)]));
    expect((await slot("mt_sneha_manager_1on1_d49")).request).toEqual(request);
    expect((await db.query("select 1 from events where action = 'meeting.postpone_requested'")).rows).toHaveLength(1);
  });

  it("decide_reschedule moves the meeting and closes the proposal together — a stale meeting rolls back both", async () => {
    await db.exec(`insert into nudges (id, agent, kind, employee_id, recipient_id, recipient_role, summary, reason, status, signals, draft_text, draft_source, proposed_changes)
      values ('nd_mt', 'nudge', 'reschedule', 'emp_sneha', 'emp_ananya', 'manager', 'Reschedule', 'reschedule:mt_sneha_manager_1on1_d49', 'proposed', '{}', 'x', 'template', '[]')`);
    const args = (meetingExpected: object) => [
      "nd_mt",
      "proposed",
      JSON.stringify({ status: "sent", decided_by: "emp_ananya" }),
      "[]",
      JSON.stringify([{ actor: "emp_ananya", action: "meeting.rescheduled", entity: "meeting", entity_id: "mt_sneha_manager_1on1_d49" }]),
      "mt_sneha_manager_1on1_d49",
      JSON.stringify(meetingExpected),
      JSON.stringify({ date: "2026-12-30", start_time: "10:00", end_time: "10:30", status: "postponed", request: null, prev_slot: { date: "2027-01-11", start: "15:00", end: "15:30" } }),
    ];
    const call = "select decide_reschedule($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6, $7::jsonb, $8::jsonb)";
    await expect(asService(() => db.query(call, args({ date: "2027-01-12", start: "15:00", end: "15:30" })))).rejects.toMatchObject({ code: "P0409" });
    expect((await db.query<{ status: string }>("select status from nudges where id = 'nd_mt'")).rows[0].status).toBe("proposed");
    expect((await slot("mt_sneha_manager_1on1_d49")).date).toBe("2027-01-11");
    await asService(() => db.query(call, args({ date: "2027-01-11", start: "15:00", end: "15:30" })));
    expect((await db.query<{ status: string }>("select status from nudges where id = 'nd_mt'")).rows[0].status).toBe("sent");
    expect(await slot("mt_sneha_manager_1on1_d49")).toMatchObject({ date: "2026-12-30", start_time: "10:00", status: "postponed", request: null });
  });

  it("decide_reschedule (migration 022) refuses a new time that would double-book an attendee — nothing is written", async () => {
    await db.exec(`insert into nudges (id, agent, kind, employee_id, recipient_id, recipient_role, summary, reason, status, signals, draft_text, draft_source, proposed_changes)
      values ('nd_clash', 'nudge', 'reschedule', 'emp_sneha', 'emp_ananya', 'manager', 'Reschedule', 'reschedule:mt_sneha_check_in_30', 'proposed', '{}', 'x', 'template', '[]')`);
    const call = "select decide_reschedule($1, 'proposed', $2::jsonb, '[]'::jsonb, '[]'::jsonb, 'mt_sneha_check_in_30', $3::jsonb, $4::jsonb)";
    const expected = JSON.stringify({ date: "2026-12-22", start: "11:30", end: "12:00" });
    // 29 Dec 11:30 is Rohan's Day-90 check (Ananya and Meera are in both).
    await expect(db.query(call, ["nd_clash", JSON.stringify({ status: "sent" }), expected, JSON.stringify({ date: "2026-12-29", start_time: "11:45", end_time: "12:15", status: "postponed" })])).rejects.toMatchObject({ code: "P0409", message: expect.stringMatching(/slot no longer free/) });
    expect((await db.query<{ status: string }>("select status from nudges where id = 'nd_clash'")).rows[0].status).toBe("proposed");
    expect((await slot("mt_sneha_check_in_30")).date).toBe("2026-12-22");
    // A free time goes through.
    await db.query(call, ["nd_clash", JSON.stringify({ status: "sent" }), expected, JSON.stringify({ date: "2026-12-24", start_time: "11:30", end_time: "12:00", status: "postponed" })]);
    expect((await slot("mt_sneha_check_in_30")).date).toBe("2026-12-24");
  });

  it("the service role may run every meeting function (the helpers too); anon and authenticated none of them", async () => {
    const fns = ["_meeting_expect(text, jsonb)", "_meeting_patch(text, jsonb)", "_meeting_slot_free(text, jsonb)", "meeting_write(text, jsonb, jsonb, jsonb)", "decide_reschedule(text, text, jsonb, jsonb, jsonb, text, jsonb, jsonb)"];
    for (const f of fns) {
      const { rows } = await db.query<{ s: boolean; a: boolean; u: boolean }>(`select has_function_privilege('service_role', '${f}', 'execute') as s, has_function_privilege('anon', '${f}', 'execute') as a, has_function_privilege('authenticated', '${f}', 'execute') as u`);
      expect(rows[0], f).toEqual({ s: true, a: false, u: false });
    }
  });

  it("the anon key may only read meetings (RLS select policy); writes are revoked", async () => {
    const { rows } = await db.query<{ cmd: string; roles: string }>("select cmd, roles::text as roles from pg_policies where tablename = 'meetings'");
    expect(rows).toEqual([{ cmd: "SELECT", roles: "{anon,authenticated}" }]);
    expect((await db.query<{ r: boolean }>("select relrowsecurity as r from pg_class where relname = 'meetings'")).rows[0].r).toBe(true);
    for (const priv of ["insert", "update", "delete", "truncate"]) {
      const r = await db.query<{ a: boolean }>(`select has_table_privilege('anon', 'meetings', '${priv}') as a`);
      expect(r.rows[0].a, priv).toBe(false);
    }
  });

  it("demo_reset puts every meeting back as seeded", async () => {
    await db.exec("delete from meetings where joiner_id = 'emp_aarav'");
    await asService(() => db.query("select demo_reset($1::jsonb)", [JSON.stringify(demoSeed())]));
    const { rows } = await db.query<{ id: string }>("select id from meetings order by id");
    expect(rows.map((r) => r.id)).toEqual(buildSeed().meetings.map((m) => m.id).sort());
    expect(await slot("mt_sneha_manager_1on1_d49")).toMatchObject({ date: "2027-01-11", start_time: "15:00", status: "scheduled", request: null });
  });
});
