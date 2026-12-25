// The brief's progress table and joiner scenarios, checked the way the dashboards compute them: the store's snapshot
// (time travel and all) → joinerSummary. And supabase/seed.sql — what `npm run db:reset` loads into the live
// database — must be exactly the seed tested here, so the live numbers can't drift from the tests.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildSeed, DEMO_TODAY, EXPECTED_PROGRESS } from "@/data/seed";
import { seedSql } from "@/data/seedSql";
import { diffDays } from "./dates";
import { freshMemory, loadSnapshot, memoryStore } from "./server/store";
import type { Snapshot } from "./types";
import { joinerSummary } from "./views";

const snapshot = () => loadSnapshot(memoryStore(freshMemory()));
const summary = (snap: Snapshot, id: string) => joinerSummary(snap, snap.employees.find((e) => e.id === id)!);
const status = (snap: Snapshot, id: string, key: string) => snap.tasks.find((t) => t.id === `${id}__${key}`)?.status;

describe("progress as the dashboards show it at the demo date", () => {
  it("Aarav 75 · Priya 45 · Rohan 90 · Sneha 35 · Kabir 60", async () => {
    const snap = await snapshot();
    expect(snap.today).toBe(DEMO_TODAY);
    const shown = Object.fromEntries(Object.keys(EXPECTED_PROGRESS).map((id) => [id, summary(snap, id).progress]));
    expect(shown).toEqual({ emp_aarav: 75, emp_priya: 45, emp_rohan: 90, emp_sneha: 35, emp_kabir: 60 });
    expect(shown).toEqual(EXPECTED_PROGRESS);
  });

  it("every seeded completion is verified, so evidence rules don't change the numbers", async () => {
    const snap = await snapshot();
    const done = snap.tasks.filter((t) => t.status === "completed");
    expect(done.every((t) => t.verified_by === "seed")).toBe(true);
    expect(snap.tasks.some((t) => t.status === "awaiting_verification")).toBe(false);
    for (const id of Object.keys(EXPECTED_PROGRESS)) expect(summary(snap, id).health.flags, id).toEqual([]);
  });

  it("supabase/seed.sql (loaded by db:reset) is exactly this seed — run `npm run db:seed:gen` if it fails", () => {
    const file = readFileSync("supabase/seed.sql", "utf8").replace(/\r\n/g, "\n");
    expect(file).toBe(seedSql(buildSeed()));
  });
});

describe("each joiner's scenario from the brief holds at the demo date", () => {
  it("Aarav: technical training done; manager feedback still pending", async () => {
    const snap = await snapshot();
    expect(status(snap, "emp_aarav", "job_training")).toBe("completed");
    expect(snap.feedback.some((f) => f.employee_id === "emp_aarav" && f.kind === "manager_note")).toBe(false);
    expect(summary(snap, "emp_aarav").health.signals.map((s) => s.key)).toContain("manager_feedback");
  });

  it("Priya: job training and role shadowing in progress", async () => {
    const snap = await snapshot();
    expect([status(snap, "emp_priya", "job_training"), status(snap, "emp_priya", "role_shadowing")]).toEqual(["in_progress", "in_progress"]);
  });

  it("Rohan: almost done; the 90-day milestone is coming up and not started", async () => {
    const snap = await snapshot();
    const m = snap.tasks.find((t) => t.id === "emp_rohan__milestone90")!;
    expect(m.status).toBe("not_started");
    const inDays = diffDays(DEMO_TODAY, m.due_date);
    expect(inDays).toBeGreaterThan(0);
    expect(inDays).toBeLessThanOrEqual(7);
    expect(snap.tasks.filter((t) => t.employee_id === "emp_rohan" && t.status !== "completed").map((t) => t.id.split("__")[1]).sort()).toEqual(["hr_project", "milestone90", "survey90"]);
  });

  it("Sneha: POSH and business orientation pending (overdue)", async () => {
    const snap = await snapshot();
    const s = summary(snap, "emp_sneha");
    for (const key of ["posh_pii", "business_orientation"]) {
      expect(status(snap, "emp_sneha", key), key).toBe("not_started");
      expect(s.overdue.some((t) => t.id === `emp_sneha__${key}`), key).toBe(true);
    }
  });

  it("Kabir: customer & product training done; functional business overview pending", async () => {
    const snap = await snapshot();
    expect([status(snap, "emp_kabir", "job_training"), status(snap, "emp_kabir", "cs_product")]).toEqual(["completed", "completed"]);
    expect(status(snap, "emp_kabir", "functional_overview")).toBe("not_started");
  });
});
