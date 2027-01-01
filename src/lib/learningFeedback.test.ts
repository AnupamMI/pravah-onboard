// Outcome-learning honesty: a "no" only counts against a strategy when the recommendation itself was wrong, an undo
// is neutral, every strategy choice logs the chance it had (for offline evaluation), and the panel says what it is.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { plainSteps } from "@/lib/agents/plain";
import { runsFor } from "@/lib/agents/view";
import { chooseStrategy, historyCases, learningStats, outcomeWindow, REJECT_REASONS, REWARD, strategyLogText, thompsonProbabilities, type RejectReason, type RewardEvent, decisionReward, seededRng, betaSample } from "@/lib/learning";
import { dismissNudge, undoAutoApproval } from "@/lib/server/approvals";
import { runAgents } from "@/lib/server/agents";
import { runAutopilot, setAutopilot } from "@/lib/server/autopilot";
import { BANDIT_NOTE, learningPanel, strategyStats } from "@/lib/server/learning";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";
import type { Nudge } from "@/lib/types";
import { testDb } from "@/test/pgHarness";
import fixture from "./__fixtures__/seedProposals.json";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "off", chat: () => Promise.reject(new Error("off")) };
let store: Store;
const events = () => store.all<RewardEvent>("reward_events");
const nudges = () => store.all<Nudge>("nudges");
beforeEach(async () => {
  store = memoryStore(freshMemory());
  await runAgents({ trigger: "demo_reset", actorId: "system" }, store, OFFLINE);
});
const reminder = async () => (await nudges()).find((n) => n.reason === "overdue:emp_neha" && n.employee_id === "emp_priya")!;

describe("rejection reasons", () => {
  it("five one-click reasons, “Other” last (the default)", () => {
    expect(REJECT_REASONS.map((r) => r.label)).toEqual(["Wrong recommendation", "Person unavailable", "Policy / timing", "Already handled", "Other"]);
  });
  it("the reward per reason: only “Wrong recommendation” is −1; the rest are recorded at 0", () => {
    const by = Object.fromEntries(REJECT_REASONS.map((r) => [r.id, REWARD[decisionReward("rejected", r.id)!]]));
    expect(by).toEqual({ wrong_recommendation: -1, person_unavailable: 0, policy_timing: 0, already_handled: 0, other: 0 });
  });
  it.each(REJECT_REASONS.map((r) => r.id))("dismissing with “%s”: stored on the decision, and the score moves only if wrong", async (id) => {
    const n = await reminder();
    const before = (await strategyStats(store)).reminder_tone.arms.find((a) => a.arm === "friendly")!;
    await dismissNudge({ actorId: "emp_neha", nudgeId: n.id, rejectReason: id as RejectReason }, store);
    expect((await nudges()).find((x) => x.id === n.id)).toMatchObject({ status: "dismissed", reject_reason: id });
    const rw = (await events()).filter((e) => e.kind === "reward" && e.nudge_id === n.id);
    expect(rw).toHaveLength(2); // recorded for both strategies (send time, tone): the choice is closed either way
    expect(new Set(rw.map((e) => e.reward))).toEqual(new Set([id === "wrong_recommendation" ? -1 : 0]));
    const after = (await strategyStats(store)).reminder_tone.arms.find((a) => a.arm === "friendly")!;
    expect(after.n - before.n).toBe(id === "wrong_recommendation" ? 1 : 0);
    // The decision's event says which reason was picked.
    const ev = (await loadSnapshot(store)).events.find((e) => e.action === "nudge.dismissed" && e.entity_id === n.id)!;
    expect((ev.after as { reject_reason: string }).reject_reason).toBe(id);
  });
  it("no reason picked = “Other” (neutral)", async () => {
    const n = await reminder();
    await dismissNudge({ actorId: "emp_neha", nudgeId: n.id }, store);
    expect((await nudges()).find((x) => x.id === n.id)!.reject_reason).toBe("other");
    expect((await events()).filter((e) => e.kind === "reward" && e.nudge_id === n.id).every((e) => e.reward === 0 && e.rule === "rejected_other")).toBe(true);
  });
  it("a closed choice isn't scored again by a later result", async () => {
    const n = await reminder();
    await dismissNudge({ actorId: "emp_neha", nudgeId: n.id, rejectReason: "already_handled" }, store);
    const count = (await events()).filter((e) => e.kind === "reward").length;
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    expect((await events()).filter((e) => e.kind === "reward" && e.nudge_id === n.id)).toHaveLength(2);
    expect((await events()).filter((e) => e.kind === "reward").length).toBeGreaterThanOrEqual(count);
  });
  it("only the server writes it: the route takes an enum, the browser sends the one click", () => {
    const route = readFileSync("src/app/api/nudges/[id]/route.ts", "utf8");
    expect(route).toContain('rejectReason: z.enum(REJECT_REASON_IDS).optional()');
    const ui = readFileSync("src/components/Agents.tsx", "utf8");
    expect(ui).toContain('act("dismiss", { rejectReason: r, ...(reason.trim() ? { reason } : {}) })');
    expect(ui).toContain('act("dismiss", { rejectReason: "other", ...(reason.trim() ? { reason } : {}) })');
  });
});

describe("undo", () => {
  const autoApproved = async () => {
    await setAutopilot({ actorId: "emp_meera", on: true }, store);
    await runAutopilot(store);
    const n = (await nudges()).find((x) => x.decided_by === "agent:autopilot" && x.status !== "proposed" && x.kind === "reminder")!;
    expect(n).toBeTruthy();
    return n;
  };
  it("an undo by a person is neutral (0), not −1", async () => {
    const n = await autoApproved();
    await undoAutoApproval({ actorId: "emp_meera", nudgeId: n.id }, store);
    const rw = (await events()).filter((e) => e.kind === "reward" && e.nudge_id === n.id);
    expect(rw.length).toBeGreaterThan(0);
    expect(rw.every((e) => e.reward === 0 && e.rule === "undone")).toBe(true);
  });
  it("…unless they pick “Wrong recommendation”", async () => {
    const n = await autoApproved();
    await undoAutoApproval({ actorId: "emp_meera", nudgeId: n.id, rejectReason: "wrong_recommendation" }, store);
    const rw = (await events()).filter((e) => e.kind === "reward" && e.nudge_id === n.id);
    expect(rw.every((e) => e.reward === -1 && e.rule === "undone_wrong")).toBe(true);
  });
});

describe("probability logging", () => {
  it("Thompson sampling's chances: exact for equal evidence, sum to 1, and match how often it actually picks", () => {
    expect(thompsonProbabilities([{ arm: "a", plus: 5, minus: 5 }, { arm: "b", plus: 5, minus: 5 }])).toEqual({ a: 0.5, b: 0.5 });
    const arms = [{ arm: "a", plus: 6, minus: 4 }, { arm: "b", plus: 4, minus: 6 }];
    const p = thompsonProbabilities(arms);
    expect(p.a + p.b).toBeCloseTo(1, 2);
    const r = seededRng(7);
    let wins = 0;
    for (let i = 0; i < 20000; i++) if (betaSample(7, 5, r) > betaSample(5, 7, r)) wins++;
    expect(Math.abs(wins / 20000 - p.a)).toBeLessThan(0.015);
  });
  it("every choice the seeded run made is logged: strategies and chances, the chosen one's chance, time, outcome window", async () => {
    const ch = (await events()).filter((e) => e.kind === "choice");
    expect(ch).toHaveLength(23);
    const today = (await loadSnapshot(store)).today;
    const stats = learningStats(historyCases());
    for (const c of ch) {
      expect(c.options!.map((o) => o.arm).sort(), c.id).toEqual(stats[c.decision].arms.map((a) => a.arm).sort());
      expect(c.options!.reduce((m, o) => m + o.p, 0)).toBeCloseTo(1, 2);
      expect(c.propensity).toBe(c.options!.find((o) => o.arm === c.arm)!.p);
      expect(c.window_end).toBe(outcomeWindow(today));
      expect(Date.parse(c.created_at)).not.toBeNaN();
    }
    // The at-risk intervention never explores: its chance is 1.0.
    const atRisk = ch.filter((c) => c.decision === "at_risk");
    expect(atRisk).toHaveLength(1);
    expect(atRisk[0].propensity).toBe(1);
    expect(atRisk[0].options).toEqual([{ arm: "buddy_checkin", p: 1 }, { arm: "manager_1on1", p: 0 }, { arm: "refresher_shadowing", p: 0 }]);
    // Reminders are sampled: their chance is Thompson sampling's, below 1.
    const tone = ch.find((c) => c.decision === "reminder_tone")!;
    expect(tone.propensity).toBe(thompsonProbabilities(stats.reminder_tone.arms).friendly);
    expect(tone.propensity!).toBeLessThan(1);
    // A sampled choice never logs a chance of exactly 1, even when it's near-certain (the morning send time).
    const time = ch.find((c) => c.decision === "reminder_time")!;
    expect(time.propensity!).toBeGreaterThan(0.999);
    expect(time.propensity!).toBeLessThan(1);
    expect(outcomeWindow("2026-12-23")).toBe("2026-12-28"); // Thu + 3 working days (Fri, Mon)
  });
  it("the welcome email's choice logs its chance too", () => {
    const c = chooseStrategy("welcome_email", "welcome_email|emp_x|0", learningStats(historyCases()));
    expect(c.propensity).toBe(c.options.find((o) => o.arm === c.arm)!.p);
    expect(c.options.map((o) => o.arm)).toEqual(["short", "detailed"]);
  });
  it("the run trace shows it (HR only): one line per run, entries for every choice", async () => {
    const snap = await loadSnapshot(store);
    const log = (snap.agent_messages as unknown as { content: { type: string; text: string; audience?: string; entries?: unknown[] } }[]).find((m) => m.content.type === "strategy_log")!;
    expect(log.content.audience).toBe("hr");
    expect(log.content.entries).toHaveLength(23);
    expect(log.content.entries![0]).toMatchObject({ decision: expect.any(String), options: expect.any(Array), arm: expect.any(String), propensity: expect.any(Number), at: expect.any(String), window_end: "2026-12-28" });
    const meera = snap.employees.find((e) => e.id === "emp_meera")!;
    const steps = plainSteps(runsFor(snap, meera)[0], snap, meera);
    const line = steps.find((s) => s.startsWith("Logged 23 choices"))!;
    expect(line).toMatch(/^Logged 23 choices with the chance each had of being picked, to check the approach offline later: at-risk help: buddy check-in 100% \(never explores\) ×1; send time: morning send \(09:30\) >99\.9% ×11; tone: friendly tone \d+\.\d% ×11\. Results are watched until 28 Dec$/);
    const ananya = snap.employees.find((e) => e.id === "emp_ananya")!;
    expect(plainSteps(runsFor(snap, ananya)[0], snap, ananya).some((s) => s.startsWith("Logged"))).toBe(false);
  });
  it("the summary line names no one", () => {
    expect(strategyLogText([{ decision: "at_risk", options: [], arm: "buddy_checkin", propensity: 1, at: "", window_end: "2026-12-28", joiner_id: "emp_sneha", nudge_id: "n1" }], "28 Dec")).not.toMatch(/Sneha|emp_/);
  });
});

describe("the 14 seeded proposals are identical", () => {
  it("same shape as the fixture, after the reset's run", async () => {
    const shape = (await nudges())
      .map((n) => ({ kind: n.kind, agent: n.agent, employee_id: n.employee_id, reason: n.reason, recipient_id: n.recipient_id }))
      .sort((a, b) => `${a.employee_id}${a.reason}${a.recipient_id}`.localeCompare(`${b.employee_id}${b.reason}${b.recipient_id}`));
    expect(shape).toHaveLength(14);
    expect(shape).toEqual((fixture as typeof shape).map((f) => ({ kind: f.kind, agent: f.agent, employee_id: f.employee_id, reason: f.reason, recipient_id: f.recipient_id })));
  });
});

describe("the panel and the docs say what it is", () => {
  it("bandit, not contextual (yet); a no only counts when the recommendation was wrong", async () => {
    const p = await learningPanel({ actorId: "emp_meera" }, store);
    expect(p.banditNote).toBe("A multi-armed bandit: it learns which strategy works on average. Learning per joiner type (contextual) is the next step.");
    expect(BANDIT_NOTE).toBe(p.banditNote);
    expect(p.countsNote).toBe("A ‘no’ only counts against a strategy when the recommendation itself was wrong");
    const ui = readFileSync("src/components/OutcomeLearning.tsx", "utf8");
    expect(ui).toContain("{panel.banditNote}");
    expect(ui).toContain("<b>{panel.countsNote}.</b>");
    const ai = readFileSync("docs/AI.md", "utf8");
    expect(ai).toContain("A ‘no’ only counts against a strategy when the recommendation itself was wrong");
    expect(ai).toContain("Logged so the policy can be evaluated offline later (inverse propensity scoring).");
  });
});

describe("the database (PGlite, schema.sql + migration 030)", () => {
  it("reject_reason is stored through decide_nudge; only the five reasons; propensity between 0 and 1", async () => {
    const db = await testDb();
    const id = "n_test";
    await db.exec(`insert into nudges (id, kind, agent, employee_id, reason, recipient_role, summary, draft_text, status) values ('${id}', 'reminder', 'nudge', 'emp_priya', 'overdue:test', 'joiner', 's', 't', 'proposed')`);
    await db.query("select decide_nudge($1, 'proposed', $2::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, null)", [id, JSON.stringify({ status: "dismissed", reject_reason: "policy_timing" })]);
    expect((await db.query<{ reject_reason: string }>(`select reject_reason from nudges where id = '${id}'`)).rows[0].reject_reason).toBe("policy_timing");
    await expect(db.exec(`update nudges set reject_reason = 'bored' where id = '${id}'`)).rejects.toThrow(/reject_reason/);
    await expect(db.exec(`insert into reward_events (id, kind, decision, arm, joiner_id, reward, reason, on_date, propensity) values ('x', 'choice', 'at_risk', 'buddy_checkin', 'emp_sneha', 0, 'r', '2026-12-23', 1.5)`)).rejects.toThrow(/propensity/);
    await db.exec(`insert into reward_events (id, kind, decision, arm, joiner_id, reward, reason, on_date, propensity, options, window_end) values ('y', 'choice', 'at_risk', 'buddy_checkin', 'emp_sneha', 0, 'r', '2026-12-23', 1, '[{"arm":"buddy_checkin","p":1}]', '2026-12-28')`);
    // Read like the rest of the row; no write for the browser roles.
    const grants = await db.query<{ grantee: string; privilege_type: string }>("select grantee, privilege_type from information_schema.role_table_grants where table_name in ('reward_events') and grantee in ('anon', 'authenticated') and privilege_type in ('INSERT', 'UPDATE', 'DELETE')");
    expect(grants.rows).toEqual([]);
    await db.close();
  }, 60_000);
  it("the migration is additive and the schema carries it", () => {
    const m = readFileSync("supabase/migrations/030_reject_reasons_propensity.sql", "utf8");
    expect(m).toMatch(/alter table nudges add column if not exists reject_reason text;/);
    expect(m).toMatch(/reject_reason    = case when p_patch \? 'reject_reason'/);
    for (const col of ["options jsonb", "propensity numeric", "window_end date"]) expect(m).toContain(`add column if not exists ${col}`);
    expect(m).not.toMatch(/drop table|drop column|truncate/i);
    expect(readFileSync("supabase/schema.sql", "utf8")).toContain("migration 030 (reject reasons, propensity log)");
  });
});

describe("honest labels", () => {
  it("“people's feedback counts”, not “rejections count”, on the landing page, the bookshelf, the README and the docs", async () => {
    const { INSIDE } = await import("@/lib/landingCopy");
    const { BOOK_DESC } = await import("@/lib/bookshelf");
    expect(INSIDE.find((t) => t.key === "learn")!.body).toBe("Favour what works; people's feedback counts.");
    expect(BOOK_DESC.learn).toContain("people's feedback counts");
    for (const f of ["src/lib/landingCopy.ts", "src/lib/bookshelf.ts", "README.md", "docs/AI.md", "docs/ARCHITECTURE.md"]) expect(readFileSync(f, "utf8"), f).not.toMatch(/rejections count/i);
  });
  it("what I'd do next includes a controlled test and contextual learning", () => {
    const arch = readFileSync("docs/ARCHITECTURE.md", "utf8");
    const next = arch.slice(arch.indexOf("## What I'd do with 2 more days"), arch.indexOf("### Why no webcam proctoring"));
    expect(next).toContain("**A controlled test of adaptive vs a fixed onboarding plan:**");
    expect(next).toContain("**Contextual learning by role and stage:**");
    expect(readFileSync("README.md", "utf8")).toContain("(docs/ARCHITECTURE.md#what-id-do-with-2-more-days)");
  });
});
