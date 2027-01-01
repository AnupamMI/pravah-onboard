import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AI_LIMITS } from "@/lib/aiUsage";
import { addDays } from "@/lib/dates";
import { anonKey, anonThrottle, takeUserQuota } from "@/lib/server/ai";
import { freshMemory, memoryStore, type Store } from "@/lib/server/store";

// Two serverless instances = two store clients over the same database (here: two wrappers over one memory store).
const twoInstances = () => {
  const mem = freshMemory();
  return { mem, a: memoryStore(mem), b: memoryStore(mem) };
};
const today = () => new Date().toISOString().slice(0, 10);

describe("daily limits live in the database (atomic counter rows in ai_usage)", () => {
  it("Ask Pravah: 20 per person per day, across instances", async () => {
    const { a, b } = twoInstances();
    for (let i = 0; i < 12; i++) expect((await takeUserQuota("emp_sneha", "assistant", AI_LIMITS.ASSISTANT_PER_USER, a)).ok).toBe(true);
    for (let i = 0; i < 8; i++) expect((await takeUserQuota("emp_sneha", "assistant", AI_LIMITS.ASSISTANT_PER_USER, b)).ok).toBe(true);
    expect(await takeUserQuota("emp_sneha", "assistant", AI_LIMITS.ASSISTANT_PER_USER, a)).toMatchObject({ ok: false, used: 20, limit: 20 });
    expect((await takeUserQuota("emp_sneha", "assistant", AI_LIMITS.ASSISTANT_PER_USER, b)).ok).toBe(false);
    expect((await takeUserQuota("emp_aarav", "assistant", AI_LIMITS.ASSISTANT_PER_USER, b)).ok).toBe(true);
  });

  it("concurrent requests never go past the limit (check and count are one step)", async () => {
    const { mem, a, b } = twoInstances();
    const results = await Promise.all(Array.from({ length: 30 }, (_, i) => takeUserQuota("emp_priya", "assistant", AI_LIMITS.ASSISTANT_PER_USER, i % 2 ? a : b)));
    expect(results.filter((r) => r.ok)).toHaveLength(AI_LIMITS.ASSISTANT_PER_USER);
    expect((mem.ai_usage as { id: string; calls: number }[]).find((r) => r.id === `${today()}|user:emp_priya:assistant`)!.calls).toBe(AI_LIMITS.ASSISTANT_PER_USER);
  });

  it("anonymous questions: 10 per network address per day, across instances; no address is stored", async () => {
    const { mem, a, b } = twoInstances();
    const results = await Promise.all(Array.from({ length: 14 }, (_, i) => anonThrottle("203.0.113.7", undefined, undefined, i % 2 ? a : b)));
    expect(results.filter((r) => r.ok)).toHaveLength(AI_LIMITS.ANON_SERVER_PER_DAY);
    expect((await anonThrottle("203.0.113.8", undefined, undefined, a)).ok).toBe(true);
    expect(JSON.stringify(mem.ai_usage)).not.toContain("203.0.113");
  });

  it("the anonymous key is the same on every instance today and changes with the day", () => {
    const d = today();
    expect(anonKey("203.0.113.7", d)).toBe(anonKey("203.0.113.7", d));
    expect(anonKey("203.0.113.7", d)).not.toBe(anonKey("203.0.113.8", d));
    expect(anonKey("203.0.113.7", d)).not.toBe(anonKey("203.0.113.7", addDays(d, 1))); // tomorrow, whatever today is
    expect(anonKey("203.0.113.7", d)).toMatch(/^anon:[0-9a-f]{16}$/);
  });

  it("a new day starts from zero", async () => {
    const { a } = twoInstances();
    const day1 = new Date("2026-12-30T10:00:00Z");
    const day2 = new Date("2026-12-31T10:00:00Z");
    for (let i = 0; i < AI_LIMITS.ANON_SERVER_PER_DAY; i++) await anonThrottle("198.51.100.1", undefined, day1, a);
    expect((await anonThrottle("198.51.100.1", undefined, day1, a)).ok).toBe(false);
    expect((await anonThrottle("198.51.100.1", undefined, day2, a)).ok).toBe(true);
  });

  it("if the database counter fails, the feature still works (the older path / this instance's count)", async () => {
    const { a } = twoInstances();
    const broken: Store = { ...a, takeUsage: () => Promise.reject(new Error("function ai_usage_take does not exist")) };
    expect((await takeUserQuota("emp_kabir", "assistant", 2, broken)).ok).toBe(true);
    expect((await takeUserQuota("emp_kabir", "assistant", 2, broken)).ok).toBe(true);
    expect((await takeUserQuota("emp_kabir", "assistant", 2, broken)).ok).toBe(false);
    expect((await anonThrottle("192.0.2.1", 1, undefined, broken)).ok).toBe(true);
    expect((await anonThrottle("192.0.2.1", 1, undefined, broken)).ok).toBe(false);
  });

  it("the Postgres function is atomic, server only, and in both the schema and a migration", () => {
    for (const f of ["supabase/schema.sql", "supabase/migrations/018_limits.sql"]) {
      const sql = readFileSync(f, "utf8");
      expect(sql, f).toMatch(/create or replace function ai_usage_take\(p_day date, p_key text, p_limit int\)/);
      expect(sql, f).toMatch(/on conflict \(id\) do update set calls = ai_usage\.calls \+ 1 where ai_usage\.calls < p_limit/);
      expect(sql, f).toContain("revoke all on function ai_usage_take(date, text, int) from public, anon, authenticated;");
    }
    // Same limits and messages as before.
    expect(AI_LIMITS.ASSISTANT_PER_USER).toBe(20);
    expect(AI_LIMITS.ANON_SERVER_PER_DAY).toBe(10);
    expect(readFileSync("src/app/api/assistant/route.ts", "utf8")).toContain("you've asked ${quota.limit} questions today, your daily limit");
    expect(readFileSync("src/lib/server/anon.ts", "utf8")).toContain("That's a lot of questions from this network today — please try again tomorrow");
  });
});
