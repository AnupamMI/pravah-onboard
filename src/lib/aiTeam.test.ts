// The AI layer for non-technical users: undo window, scoped counts, plain wording, button labels.
import { beforeEach, describe, expect, it } from "vitest";
import { approveEffect, approveLabel, foundLines, isBulkReminder, JARGON, newInRun, plainSteps, plainTitle, queueGroups, rowAction } from "@/lib/agents/plain";
import { queueFor, runsFor } from "@/lib/agents/view";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { deferAction, onPageLeave, UNDO_MS, type Clock } from "@/lib/client/deferred";
import { runAgents } from "@/lib/server/agents";
import { approveNudge } from "@/lib/server/approvals";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";
import type { Employee, Nudge, Snapshot } from "@/lib/types";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "LLM_PROVIDER=none", chat: () => Promise.reject(new Error("offline")) };

/** A clock the test moves by hand. */
function fakeClock() {
  let t = 0;
  let timers: { at: number; fn: () => void; id: number }[] = [];
  let seq = 0;
  const clock: Clock = {
    now: () => t,
    setTimeout: (fn, ms) => (timers.push({ at: t + ms, fn, id: ++seq }), seq),
    clearTimeout: (id) => (timers = timers.filter((x) => x.id !== id)),
  };
  const advance = async (ms: number) => {
    t += ms;
    for (const x of timers.filter((x) => x.at <= t)) {
      timers = timers.filter((y) => y !== x);
      x.fn();
    }
    for (let i = 0; i < 20; i++) await Promise.resolve(); // let the write settle
  };
  return { clock, advance };
}

let mem: ReturnType<typeof freshMemory>;
let store: Store;
let snap: Snapshot;
const who = (id: string) => snap.employees.find((e) => e.id === id) as Employee;

beforeEach(async () => {
  mem = freshMemory();
  store = memoryStore(mem);
  await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
  snap = await loadSnapshot(store);
});

describe("approve with a 10-second undo", () => {
  const status = (id: string) => (mem.nudges as unknown as Nudge[]).find((n) => n.id === id)!.status;

  it("writes nothing before the window ends, then writes once", async () => {
    const n = queueFor(snap, who("emp_meera")).find((x) => x.kind !== "plan_change")!;
    const { clock, advance } = fakeClock();
    let writes = 0;
    const d = deferAction(() => (writes++, approveNudge({ actorId: "emp_meera", nudgeId: n.id }, store)), { clock });
    expect(UNDO_MS).toBe(10_000);
    expect(d.until).toBe(10_000);
    await advance(9_999);
    expect(writes).toBe(0);
    expect(status(n.id)).toBe("proposed");
    expect(d.state()).toBe("pending");
    await advance(1);
    expect(writes).toBe(1);
    expect(status(n.id)).toBe("sent");
    expect(d.state()).toBe("done");
    expect(d.cancel()).toBe(false); // too late to undo
    await advance(60_000);
    expect(writes).toBe(1);
  });

  it("Undo inside the window means nothing is ever written", async () => {
    const n = queueFor(snap, who("emp_meera"))[0];
    const { clock, advance } = fakeClock();
    let writes = 0;
    const d = deferAction(() => (writes++, approveNudge({ actorId: "emp_meera", nudgeId: n.id }, store)), { clock });
    await advance(5_000);
    expect(d.cancel()).toBe(true);
    await advance(60_000);
    expect(writes).toBe(0);
    expect(status(n.id)).toBe("proposed");
    expect(d.state()).toBe("cancelled");
  });

  it("keeps the 409: a second approval after the window fails like before", async () => {
    const n = queueFor(snap, who("emp_meera")).find((x) => x.kind !== "plan_change")!;
    const { clock, advance } = fakeClock();
    const errors: unknown[] = [];
    deferAction(() => approveNudge({ actorId: "emp_meera", nudgeId: n.id }, store), { clock });
    deferAction(() => approveNudge({ actorId: "emp_meera", nudgeId: n.id }, store), { clock, onError: (e) => errors.push(e) });
    await advance(UNDO_MS);
    expect(status(n.id)).toBe("sent");
    expect(errors).toHaveLength(1);
    expect((errors[0] as { status?: number }).status).toBe(409);
  });
});

describe("leaving the page during the undo window", () => {
  const status = (id: string) => (mem.nudges as unknown as Nudge[]).find((n) => n.id === id)!.status;
  /** A fake window + document that can fire events. */
  function fakePage() {
    const handlers: Record<string, Set<() => void>> = {};
    const target = { addEventListener: (t: string, fn: () => void) => (handlers[t] ??= new Set()).add(fn), removeEventListener: (t: string, fn: () => void) => handlers[t]?.delete(fn) };
    const doc = { ...target, visibilityState: "visible" };
    const fire = (t: string) => handlers[t]?.forEach((fn) => fn());
    return { win: target, doc, fire };
  }

  it("commits the pending approval at once (keepalive path), exactly once, and the timer doesn't write again", async () => {
    const n = queueFor(snap, who("emp_meera")).find((x) => x.kind !== "plan_change")!;
    const { clock, advance } = fakeClock();
    const page = fakePage();
    const calls: string[] = [];
    const write = (how: string) => () => (calls.push(how), approveNudge({ actorId: "emp_meera", nudgeId: n.id }, store));
    const d = deferAction(write("timer"), { clock, now: write("keepalive") });
    const off = onPageLeave(page.win, page.doc, () => d.flush());
    await advance(2_000);
    expect(status(n.id)).toBe("proposed");
    page.fire("pagehide");
    await advance(0);
    expect(calls).toEqual(["keepalive"]);
    expect(status(n.id)).toBe("sent");
    page.fire("pagehide"); // a second event: nothing more
    await advance(60_000);
    expect(calls).toEqual(["keepalive"]);
    expect(d.cancel()).toBe(false); // too late to undo once it's sent
    off();
  });

  it("a tab switch (hidden) commits; becoming visible doesn't; Undo before leaving means nothing is written", async () => {
    const [a, b] = queueFor(snap, who("emp_meera")).filter((x) => x.kind !== "plan_change");
    const { clock, advance } = fakeClock();
    const page = fakePage();
    const da = deferAction(() => approveNudge({ actorId: "emp_meera", nudgeId: a.id }, store), { clock });
    const db = deferAction(() => approveNudge({ actorId: "emp_meera", nudgeId: b.id }, store), { clock });
    onPageLeave(page.win, page.doc, () => [da, db].forEach((d) => d.flush()));
    expect(db.cancel()).toBe(true); // Undo on b
    page.doc.visibilityState = "visible";
    page.fire("visibilitychange");
    await advance(0);
    expect(status(a.id)).toBe("proposed");
    page.doc.visibilityState = "hidden";
    page.fire("visibilitychange");
    await advance(0);
    expect(status(a.id)).toBe("sent");
    expect(status(b.id)).toBe("proposed");
    await advance(60_000);
    expect(status(b.id)).toBe("proposed");
  });

  it("keeps the 409: if someone else decided first, the leave-time write fails the same way", async () => {
    const n = queueFor(snap, who("emp_meera")).find((x) => x.kind !== "plan_change")!;
    const { clock, advance } = fakeClock();
    const errors: unknown[] = [];
    await approveNudge({ actorId: "emp_meera", nudgeId: n.id }, store); // another tab got there first
    const d = deferAction(() => approveNudge({ actorId: "emp_meera", nudgeId: n.id }, store), { clock, onError: (e) => errors.push(e) });
    expect(d.flush()).toBe(true);
    await advance(0);
    expect(errors).toHaveLength(1);
    expect((errors[0] as { status?: number }).status).toBe(409);
    expect(d.state()).toBe("failed");
  });
});

describe("scoped, consistent counts", () => {
  it("a manager's board, queue and run counts only cover their own joiners and agree with each other", () => {
    for (const id of ["emp_ananya", "emp_rahul", "emp_neha", "emp_meera"]) {
      const me = who(id);
      if (!me) continue;
      const queue = queueFor(snap, me);
      const mine = new Set(me.role === "hr" ? snap.employees.filter((e) => e.role === "joiner").map((e) => e.id) : snap.employees.filter((e) => e.role === "joiner" && e.manager_id === me.id).map((e) => e.id));
      const lines = foundLines(snap, me);
      const shown = lines.flatMap((l) => (l.kind === "joiner" ? [l.joiner.id] : l.joiners.map((j) => j.id)));
      expect(new Set(shown)).toEqual(mine);
      expect(lines.reduce((s, l) => s + l.suggestions, 0)).toBe(queue.length);
      const q = queueGroups(snap, me);
      expect(q.total).toBe(queue.length);
      expect(q.urgent + q.canWait).toBe(q.total);
      expect(q.groups.every((g) => mine.has(g.joiner.id))).toBe(true);
      const run = runsFor(snap, me)[0];
      if (run) expect(newInRun(snap, me, run)).toBeLessThanOrEqual(queue.length);
    }
    // The manager sees fewer than HR (the old "8 · 12 new" mixed a scoped count with everyone's).
    const hr = who("emp_meera");
    const ananya = who("emp_ananya");
    expect(newInRun(snap, ananya, runsFor(snap, ananya)[0])).toBeLessThan(newInRun(snap, hr, runsFor(snap, hr)[0]));
  });

  it("urgent first: the queue header splits urgent vs can wait, and the board lists who needs help first", () => {
    const hr = who("emp_meera");
    const q = queueGroups(snap, hr);
    expect(q.urgent).toBeGreaterThan(0);
    expect(q.groups[0].joiner.id).toBe("emp_sneha");
    const lines = foundLines(snap, hr);
    expect(lines[0]).toMatchObject({ kind: "joiner", band: "needs_support" });
    expect(lines[0].text).toMatch(/^Sneha · Needs support · \d+ suggestions?$/);
    const ok = lines.find((l) => l.kind === "on_track")!;
    expect(ok.text).toMatch(/on track ✓/);
    expect(lines.at(-1)).toBe(ok);
  });

  it("a re-run with no changes says so plainly", async () => {
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    const again = await loadSnapshot(store);
    const me = again.employees.find((e) => e.id === "emp_meera")!;
    const steps = plainSteps(runsFor(again, me)[0], again, me);
    expect(steps).toContain("No new feedback since last time");
    expect(steps.at(-1)).toBe("Nothing new for you to decide");
    for (const s of steps) expect(s, s).not.toMatch(JARGON);
  });

  it("'How the agents got here' is plain: no jargon, starts with who was checked, mentions Sneha's health", () => {
    for (const id of ["emp_meera", "emp_ananya"]) {
      const me = who(id);
      const steps = plainSteps(runsFor(snap, me)[0], snap, me);
      expect(steps.length).toBeGreaterThan(1);
      expect(steps[0]).toMatch(/^Looked at \d+ joiners?/);
      for (const s of steps) expect(s, s).not.toMatch(JARGON);
      for (const s of steps) expect(s, s).not.toMatch(/\bLLM\b|run_|recompute|band/i);
    }
    const hrSteps = plainSteps(runsFor(snap, who("emp_meera"))[0], snap, who("emp_meera"));
    expect(hrSteps.some((s) => /^Sneha's health is 20 \(Needs support\)$/.test(s))).toBe(true);
    expect(hrSteps.some((s) => /^Read \d+ pieces of feedback and found \d+ recurring themes?$/.test(s))).toBe(true);
  });
});

describe("approve buttons say what they do", () => {
  const base = (over: Partial<Nudge>): Nudge => ({ id: "x", employee_id: "emp_sneha", task_id: null, agent: "nudge", kind: "reminder", recipient_role: "joiner", recipient_id: "emp_sneha", reason: "overdue:x", summary: "", draft_text: "", draft_source: "template", signals: { items: [], trigger: "" }, proposed_changes: null, status: "proposed", run_id: null, decided_by: null, decided_at: null, decided_on: null, dismiss_reason: null, created_at: "", updated_at: "", ...over });

  it("maps every proposal type to its action", () => {
    expect(approveLabel(base({}), snap)).toBe("Send email to Sneha");
    expect(approveLabel(base({ kind: "escalation", recipient_role: "hr", recipient_id: "emp_meera" }), snap)).toBe("Send email to Meera");
    expect(approveLabel(base({ recipient_role: "it", recipient_id: null }), snap)).toBe("Send email to IT");
    expect(approveLabel(base({ reason: "expectations_gap", recipient_role: "manager", recipient_id: "emp_ananya" }), snap)).toBe("Book 1:1");
    const add = { op: "add" as const, task: { id: "t", title: "Buddy check-in (30 min)", phase: "post" as const, owner_role: "buddy" as const, owner_id: "emp_pooja", mandatory: false, tags: [], start_date: "2026-12-23", due_date: "2026-12-26" }, why: "" };
    const move = { op: "reschedule" as const, task_id: "f", title: "Functional Business Overview", from: { start_date: "2026-12-20", due_date: "2026-12-25" }, to: { start_date: "2026-12-27", due_date: "2027-01-02" }, why: "" };
    expect(approveLabel(base({ kind: "plan_change", proposed_changes: [add, move] }), snap)).toBe("Add to Sneha's plan");
    expect(approveLabel(base({ kind: "plan_change", proposed_changes: [move] }), snap)).toBe("Change Sneha's plan");
    expect(approveLabel(base({ kind: "plan_change", proposed_changes: [{ ...add, task: { ...add.task, title: "1:1 with manager" } }] }), snap)).toBe("Book 1:1");
    const effect = approveEffect(base({ kind: "plan_change", proposed_changes: [add] }), snap);
    expect(effect).toMatch(/^A 30-min buddy check-in with Pooja is added to Sneha's plan, due 26 Dec/);
    expect(approveEffect(base({ kind: "escalation", recipient_role: "hr", recipient_id: "emp_meera" }), snap)).toMatch(/^An email goes to Meera Joshi .*\(demo — not really sent\)\.$/);
  });

  it("every live proposal gets a specific label and an 'If you approve' sentence", () => {
    for (const n of queueFor(snap, who("emp_meera"))) {
      const label = approveLabel(n, snap);
      expect(label, n.reason).toMatch(/^(Send email to \S+|Add to \S+'s plan|Change \S+'s plan|Book 1:1|Reschedule & send notices)$/);
      expect(label).not.toMatch(/undefined|null/);
      const effect = approveEffect(n, snap);
      expect(effect).toMatch(/demo — not really sent/);
      expect(effect).not.toMatch(/undefined|null|NaN/);
    }
  });
});

describe("compact queue rows: one plain sentence and a short button", () => {
  const byReason = (r: string, to?: string) => queueFor(snap, who("emp_meera")).find((n) => n.reason === r && (!to || n.recipient_id === to))!;

  it("matches the brief's examples, keeping dates and day counts", () => {
    const meera = who("emp_meera");
    const esc = byReason("compliance_escalation");
    expect(plainTitle(esc, snap, meera)).toBe("Escalate Sneha's 5 overdue required trainings to HR (Meera)");
    expect(rowAction(esc, snap)).toBe("Send to Meera");
    const rem = byReason("overdue:emp_ananya");
    expect(plainTitle(rem, snap, meera)).toBe("Remind Ananya: Manager & Buddy Calls for Sneha is 33 days late (+3 more)");
    expect(rowAction(rem, snap)).toBe("Send reminder");
    const plan = byReason("adaptive_journey");
    expect(plainTitle(plan, snap, meera)).toBe("Add a 30-min buddy check-in with Pooja to Sneha's plan, and move Functional Business Overview to 27 Dec");
    expect(rowAction(plan, snap)).toBe("Add to plan");
    const gap = byReason("expectations_gap");
    expect(plainTitle(gap, snap, meera)).toBe("Ask Ananya to talk about role expectations with Sneha in their next 1:1");
    expect(plainTitle(gap, snap, who("emp_ananya"))).toBe("Talk about role expectations with Sneha in your next 1:1");
    expect(rowAction(gap, snap)).toBe("Book 1:1");
  });

  it("every live suggestion: no technical or legal-sounding wording, no gaps, a short button", () => {
    for (const me of ["emp_meera", "emp_ananya", "emp_vikram"].map(who)) {
      for (const n of queueFor(snap, me)) {
        const t = plainTitle(n, snap, me);
        expect(t, `${n.reason}: ${t}`).not.toMatch(/mandatory\/compliance|more than \d+ days late —|escalation to|— reminder to|proposing|\bundefined\b|\bnull\b|\bNaN\b/i);
        expect(JARGON.test(t), t).toBe(false);
        expect(t.length, t).toBeLessThan(140);
        expect(t.charAt(0), t).toMatch(/[A-Z]/);
        const a = rowAction(n, snap);
        expect(a.split(" ").length, a).toBeLessThanOrEqual(4);
        expect(a).not.toMatch(/undefined|null/);
      }
    }
  });

  it("'Approve all reminders' takes plain reminders only — never escalations, plan changes or 1:1 bookings", () => {
    const sneha = queueGroups(snap, who("emp_meera")).groups.find((g) => g.joiner.id === "emp_sneha")!;
    const bulk = sneha.items.filter(isBulkReminder);
    expect(bulk.length).toBe(4);
    expect(bulk.every((n) => n.kind === "reminder" && n.reason !== "expectations_gap")).toBe(true);
    expect(sneha.items.filter((n) => !isBulkReminder(n)).map((n) => n.reason).sort()).toEqual(["adaptive_journey", "compliance_escalation", "expectations_gap", "reschedule:mt_sneha_check_in_30"]);
  });

  it("each 'Approve all' item is its own write: one approves, a conflicting second click gets 409, the others still go through", async () => {
    const bulk = queueGroups(snap, who("emp_meera")).groups.find((g) => g.joiner.id === "emp_sneha")!.items.filter(isBulkReminder);
    await approveNudge({ nudgeId: bulk[0].id, actorId: "emp_meera" }, store);
    await expect(approveNudge({ nudgeId: bulk[0].id, actorId: "emp_meera" }, store)).rejects.toMatchObject({ status: 409 });
    for (const n of bulk.slice(1)) await approveNudge({ nudgeId: n.id, actorId: "emp_meera" }, store);
    expect(bulk.map((n) => (mem.nudges as unknown as Nudge[]).find((x) => x.id === n.id)!.status)).toEqual(["sent", "sent", "sent", "sent"]);
  });
});
