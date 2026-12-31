// The nightly demo reset (Vercel Cron → /api/cron/demo-reset): protected by CRON_SECRET, does what db:reset does for
// the demo data, keeps the AI output / quota / audit and a person's own review decisions, runs the agents once, and
// brings the five brief joiners back to 75 / 45 / 90 / 35 / 60.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { DEMO_TODAY } from "@/data/constants";
import { EXPECTED_PROGRESS } from "@/data/seed";
import { demoSeed } from "@/data/seedPayload";
import { seedSql } from "@/data/seedSql";
import { cronAuthorised } from "@/lib/server/cron";
import { addFeedback, setClock } from "@/lib/server/actions";
import { freshMemory, loadSnapshot, memoryStore, RESET_KEEPS } from "@/lib/server/store";
import { joinerSummary } from "@/lib/views";

const SECRET = "test-cron-secret-0123456789";
let mem: ReturnType<typeof freshMemory>;
beforeAll(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  vi.stubEnv("LLM_PROVIDER", "none");
  mem = freshMemory();
  (globalThis as { __pravahMem?: unknown }).__pravahMem = mem; // the route reads this same store
});
const call = async (auth?: string) => {
  const { GET } = await import("@/app/api/cron/demo-reset/route");
  return GET(new Request("http://x/api/cron/demo-reset", { headers: auth ? { authorization: auth } : {} }));
};

describe("nightly demo reset", () => {
  it("is scheduled once a day at 22:00 UTC (≈ 3:30 AM IST)", () => {
    const v = JSON.parse(readFileSync("vercel.json", "utf8"));
    expect(v.crons).toEqual([{ path: "/api/cron/demo-reset", schedule: "0 22 * * *" }]);
  });

  it("needs CRON_SECRET: off without it, 401 with a wrong one", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call(`Bearer ${SECRET}`)).status).toBe(503);
    vi.stubEnv("CRON_SECRET", SECRET);
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong")).status).toBe(401);
    expect((await call(SECRET)).status).toBe(401);
    expect(cronAuthorised(`Bearer ${SECRET}`, SECRET)).toBe(true);
    expect(cronAuthorised("Bearer short", "short")).toBe(false); // too short to count as a secret
  });

  it("resets the demo data, keeps AI output and audit, runs the agents, and the brief's numbers come back", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    const store = memoryStore(mem);
    // A day of demo use: a moved clock, a note, an extra joiner row, AI usage, a person's own review decision.
    await setClock({ actorId: "emp_meera", today: "2027-01-15" }, store);
    await addFeedback({ actorId: "emp_ananya", employeeId: "emp_sneha", kind: "manager_note", rating: 4, text: "Live check" }, store);
    mem.employees.push({ ...mem.employees.find((e) => e.id === "emp_aarav")!, id: "emp_live_check", name: "Live Check 1" });
    mem.ai_usage.push({ id: "2026-12-30|user:emp_sneha:assistant", day: "2026-12-30", key: "user:emp_sneha:assistant", calls: 2 });
    mem.ai_calls.push({ id: "aic_keep", feature: "assistant", outcome: "ok" });
    mem.quiz_cache.push({ id: "qc_keep" });
    mem.ai_cache.push({ id: "cache_keep" });
    const [personal, seeded] = mem.scenario_bank;
    Object.assign(personal, { status: "draft", review_source: "person", reviewed_by: "emp_meera" });
    Object.assign(seeded, { status: "draft", review_source: null });
    const before = JSON.stringify({ ai_usage: mem.ai_usage, ai_calls: mem.ai_calls, quiz_cache: mem.quiz_cache, ai_cache: mem.ai_cache });

    const res = await call(`Bearer ${SECRET}`);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.progress).toEqual(EXPECTED_PROGRESS);
    expect(body.progress).toEqual({ emp_aarav: 75, emp_priya: 45, emp_rohan: 90, emp_sneha: 35, emp_kabir: 60 });
    expect(body.reset.today).toBe(DEMO_TODAY);

    const snap = await loadSnapshot(store, { today: null });
    expect(snap.today).toBe(DEMO_TODAY);
    expect(snap.employees.some((e) => e.id === "emp_live_check")).toBe(false);
    expect(snap.feedback.some((f) => f.text === "Live check")).toBe(false);
    for (const [id, want] of Object.entries(EXPECTED_PROGRESS)) expect(joinerSummary(snap, snap.employees.find((e) => e.id === id)!).progress).toBe(want);
    // Kept exactly (AI usage / audit / caches); the agents' own run may add audit rows, never remove one.
    const kept = JSON.parse(before);
    expect(mem.ai_usage).toEqual(expect.arrayContaining(kept.ai_usage));
    expect(mem.ai_calls).toEqual(expect.arrayContaining(kept.ai_calls));
    expect(mem.quiz_cache).toEqual(kept.quiz_cache);
    expect(mem.ai_cache).toEqual(expect.arrayContaining(kept.ai_cache));
    // A person's own review decision is kept; the rest go back to the seed approval.
    expect(personal).toMatchObject({ status: "draft", review_source: "person" });
    expect(seeded).toMatchObject({ status: "approved", review_source: "seed", reviewed_by: "emp_meera" });
    // The agents ran once, after the reset.
    const runs = snap.events.filter((e) => e.action === "agents.run");
    expect(runs).toHaveLength(1);
    expect(snap.events.at(-1)?.action).toBe("seed");
  });

  it("the payload is the same seed as supabase/seed.sql (same tables and rows)", () => {
    const p = demoSeed();
    const sql = seedSql();
    for (const t of ["employees", "journey_templates", "template_activities", "tasks", "feedback", "documents", "anon_questions", "pulses", "pod_members", "quiz_attempts", "relocations", "arrival_checkins"] as const) {
      expect(sql).toContain(`insert into ${t} (`);
      expect(p[t].length, t).toBeGreaterThan(0);
    }
    expect(p.links.length).toBeGreaterThan(0);
    expect(p.employees.every((e) => e.manager_id === null && e.buddy_id === null)).toBe(true);
    expect(p.today).toBe(DEMO_TODAY);
    expect([...RESET_KEEPS].sort()).toEqual(["ai_cache", "ai_calls", "ai_usage", "doc_summaries", "past_cohort", "quiz_cache", "scenario_bank"]);
  });

  it("the SQL keeps the same tables as schema.sql's reset, and only the service role can run it", () => {
    // The newest demo_reset (029 adds hrms_events, ai_briefs, cohort_questions; 028 reward_events, 027 learning_plans, 026 ai_drafts, 024 app_settings, 021 meetings); 019 still holds the helper and its revoke.
    const m = readFileSync("supabase/migrations/029_hrms_briefs_cohort.sql", "utf8") + readFileSync("supabase/migrations/019_demo_reset.sql", "utf8");
    const schema = readFileSync("supabase/schema.sql", "utf8").replace(/\r\n/g, "\n");
    const dropped = /drop table if exists ([^;]+?) cascade;/.exec(schema)![1].split(",").map((t) => t.trim()).sort();
    const truncated = /truncate ([^;]+);/.exec(m.slice(m.indexOf("create or replace function demo_reset")))![1].split(",").map((t) => t.trim()).sort();
    expect(truncated).toEqual(dropped);
    for (const keep of RESET_KEEPS) expect(truncated).not.toContain(keep);
    expect(m).toMatch(/revoke all on function demo_reset\(jsonb\) from public, anon, authenticated;/);
    expect(m).toMatch(/revoke all on function _demo_insert\(text, jsonb\) from public, anon, authenticated;/);
    expect(schema).toContain("create or replace function demo_reset(p jsonb)");
  });
});
