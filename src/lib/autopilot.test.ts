// Autopilot (src/lib/autopilot.ts, src/lib/server/autopilot.ts): which proposals it may approve (rules, every type the
// agents make is classified, unknown → a person), that it approves through the same approval path as a person (same
// events, actor "agent:autopilot", plus "nudge.auto_approved"), never touches always-human types, lets people win,
// is idempotent, can be undone, is HR-only to switch, and that the reset turns it off. In-memory store, AI offline.
import { readFileSync, readdirSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { demoSeed } from "@/data/seedPayload";
import { AUTOPILOT_ACTOR, AUTOPILOT_COVERS, AUTOPILOT_DRAFTS, AUTOPILOT_NEVER, AUTOPILOT_TABLE, autopilotClass, closedByAgents, draftAutopilotClass, isAutoApproved } from "@/lib/autopilot";
import { DRAFT_KINDS } from "@/lib/prejoinPack";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { decidedFor } from "@/lib/agents/view";
import { describeEvent } from "@/lib/client/data";
import { runAgents } from "@/lib/server/agents";
import { approveNudge, dismissNudge, editNudge, undoAutoApproval } from "@/lib/server/approvals";
import { autopilotOn, runAutopilot, setAutopilot } from "@/lib/server/autopilot";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";
import type { AppEvent, Employee, Nudge, NudgeKind } from "@/lib/types";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "LLM_PROVIDER=none", chat: () => Promise.reject(new Error("offline")) };
const LOW_RISK = ["overdue:emp_sneha", "overdue:emp_priya", "arrival_help"]; // what the seeded run makes that Autopilot may take

let store: Store;
const nudges = () => store.all<Nudge>("nudges");
const events = () => store.all<AppEvent>("events");
const run = () => runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
const n = (p: Partial<Nudge>) => ({ kind: "reminder" as NudgeKind, reason: "x", recipient_role: "joiner" as const, recipient_id: "emp_sneha", employee_id: "emp_sneha", ...p });

beforeEach(() => {
  store = memoryStore(freshMemory());
});

describe("Autopilot: what it may approve (rules)", () => {
  it("every proposal kind is classified, and only reminders can ever be low risk", () => {
    const kinds: NudgeKind[] = ["reminder", "escalation", "plan_change", "exit_action", "learning", "reschedule"];
    expect(new Set(AUTOPILOT_TABLE.map((r) => r.kind))).toEqual(new Set(kinds));
    for (const kind of kinds.filter((k) => k !== "reminder")) {
      expect(autopilotClass(n({ kind, reason: "anything" })).auto, kind).toBe(false);
      expect(AUTOPILOT_TABLE.filter((r) => r.kind === kind).every((r) => r.auto === "always a person"), kind).toBe(true);
    }
  });

  it("every reason the agents' code can produce has a row in the table (so nothing falls through to 'unknown')", () => {
    const files = ["src/lib/agentRules.ts", ...readdirSync("src/lib/agents").filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `src/lib/agents/${f}`)];
    const reasons = files.flatMap((f) => [...readFileSync(f, "utf8").matchAll(/\breason: [`"]([a-z_]+)(:?)/g)].map((m) => m[1] + m[2]));
    expect(reasons.length).toBeGreaterThan(10);
    const prefixes = AUTOPILOT_TABLE.map((r) => r.reason.replace(/<[^>]+>|\*$/g, ""));
    for (const r of new Set(reasons)) expect(prefixes.some((p) => p === r || (p.endsWith(":") && r === p)), r).toBe(true);
    // The Follow-up agent's reason is built in meetings.ts as reschedule:<meeting id>.
    expect(readFileSync("src/lib/agents/meetings.ts", "utf8")).toMatch(/=> `reschedule:\$\{/);
  });

  it("reminders: low risk only to the joiner themselves, or a buddy's check-in; managers, HR, IT, exits → a person", () => {
    expect(autopilotClass(n({ reason: "overdue:emp_sneha" })).auto).toBe(true);
    expect(autopilotClass(n({ reason: "policy_ack" })).auto).toBe(true);
    expect(autopilotClass(n({ reason: "prejoin:emp_sneha" })).auto).toBe(true);
    expect(autopilotClass(n({ reason: "arrival_help", recipient_role: "buddy", recipient_id: "emp_pooja" })).auto).toBe(true);
    expect(autopilotClass(n({ reason: "overdue:emp_ananya", recipient_role: "manager", recipient_id: "emp_ananya" })).auto).toBe(false);
    expect(autopilotClass(n({ reason: "overdue:emp_pooja", recipient_role: "buddy", recipient_id: "emp_pooja" })).auto).toBe(false);
    expect(autopilotClass(n({ reason: "overdue:it", recipient_role: "it", recipient_id: null })).auto).toBe(false);
    expect(autopilotClass(n({ reason: "overdue:emp_rohan", recipient_role: "joiner", recipient_id: "emp_rohan" })).auto).toBe(false); // another joiner
    expect(autopilotClass(n({ reason: "arrival_help", recipient_role: "hr", recipient_id: "emp_meera" })).auto).toBe(false);
    for (const reason of ["manager_feedback", "milestone_prep", "expectations_gap", "pod_lunch:pod_1", "exit:notify_buddy", "exit:cancel_it", "compliance_escalation"]) expect(autopilotClass(n({ reason })).auto, reason).toBe(false);
  });

  it("an unknown kind or reason is never auto-approved", () => {
    expect(autopilotClass(n({ reason: "something_new" }))).toEqual({ auto: false, rule: "Unknown type — a person decides" });
    expect(autopilotClass(n({ kind: "brand_new" as NudgeKind })).auto).toBe(false);
  });
});

describe("Autopilot: the switch", () => {
  it("is off by default; only HR can switch it, checked on the server; the change is logged", async () => {
    expect(await autopilotOn(store)).toBe(false);
    expect((await loadSnapshot(store, { today: null })).autopilot?.on).toBe(false);
    for (const who of ["emp_ananya", "emp_sneha", "emp_pooja"]) await expect(setAutopilot({ actorId: who, on: true }, store), who).rejects.toMatchObject({ status: 403 });
    await expect(setAutopilot({ actorId: "emp_nobody", on: true }, store)).rejects.toMatchObject({ status: 404 });
    expect(await autopilotOn(store)).toBe(false);
    await setAutopilot({ actorId: "emp_meera", on: true }, store);
    const snap = await loadSnapshot(store, { today: null });
    expect(snap.autopilot).toMatchObject({ on: true, updated_by: "emp_meera" });
    const ev = (await events()).find((e) => e.action === "settings.autopilot_changed")!;
    expect(ev).toMatchObject({ actor: "emp_meera", after: { on: true } });
    expect(describeEvent(ev, snap)).toBe("Meera Joshi switched Autopilot on");
  });

  it("a database without the settings table yet (migration 024 not applied) reads as off; the snapshot still loads", async () => {
    const broken: Store = { ...store, all: (async (t: string) => (t === "app_settings" ? Promise.reject(new Error("relation does not exist")) : store.all(t as never))) as Store["all"] };
    expect(await autopilotOn(broken)).toBe(false);
    expect((await loadSnapshot(broken, { today: null })).autopilot?.on).toBe(false);
    expect((await runAutopilot(broken)).approved).toEqual([]);
  });

  it("the nightly reset (resetDemo) turns it off again", async () => {
    await setAutopilot({ actorId: "emp_meera", on: true }, store);
    await store.resetDemo(demoSeed());
    expect(await autopilotOn(store)).toBe(false);
  });

  it("the route lets the server decide who may switch it (no role check in the browser body)", () => {
    const route = readFileSync("src/app/api/autopilot/route.ts", "utf8");
    expect(route).toMatch(/setAutopilot\(/);
    expect(readFileSync("src/lib/server/autopilot.ts", "utf8")).toMatch(/canSetAutopilot\(actor\)/);
  });
});

describe("Autopilot: approving", () => {
  it("off: the agents only propose — nothing is approved", async () => {
    const r = await run();
    expect(r.auto_approved).toBe(0);
    expect((await nudges()).every((x) => x.status === "proposed")).toBe(true);
  });

  it("on: approves exactly the low-risk ones through the same path as a person — same events, actor agent:autopilot, plus auto_approved", async () => {
    await setAutopilot({ actorId: "emp_meera", on: true }, store);
    const r = await run();
    const all = await nudges();
    const auto = all.filter(isAutoApproved);
    expect(auto.map((x) => x.reason).sort()).toEqual([...LOW_RISK].sort());
    expect(r.auto_approved).toBe(LOW_RISK.length);
    for (const x of auto) {
      expect(x).toMatchObject({ status: "sent", decided_by: AUTOPILOT_ACTOR, decided_on: "2026-12-23" });
      const mine = (await events()).filter((e) => e.entity_id === x.id);
      // A person's approval writes nudge.sent_simulated; Autopilot writes the same, plus nudge.auto_approved.
      expect(mine.map((e) => e.action).sort()).toEqual(["nudge.auto_approved", "nudge.sent_simulated"]);
      expect(mine.every((e) => e.actor === AUTOPILOT_ACTOR)).toBe(true);
      expect(mine.find((e) => e.action === "nudge.sent_simulated")!.after).toMatchObject({ status: "sent", simulated: true });
      expect(mine.find((e) => e.action === "nudge.auto_approved")!.after).toMatchObject({ status: "sent", simulated: true, rule: expect.any(String) });
    }
    // Never an always-human type: escalation, plan change, reschedule and every message to a manager / HR / buddy wait.
    const waiting = all.filter((x) => x.status === "proposed");
    expect(waiting.length).toBe(all.length - LOW_RISK.length);
    expect(waiting.every((x) => !autopilotClass(x).auto)).toBe(true);
    expect(waiting.map((x) => x.kind)).toEqual(expect.arrayContaining(["escalation", "plan_change", "reschedule"]));
    // Shown as decided (with the badge), not hidden like the Coordinator's closes; the run's text says Autopilot is on.
    const snap = await loadSnapshot(store, { today: null });
    const meera = snap.employees.find((e) => e.id === "emp_meera") as Employee;
    expect(decidedFor(snap, meera).filter(isAutoApproved).length).toBe(LOW_RISK.length);
    expect(auto.every((x) => !closedByAgents(x))).toBe(true);
    expect(JSON.stringify(snap.agent_messages)).toMatch(/Autopilot is on: it approves low-risk reminders to joiners; everything else waits for a person\./);
  });

  it("idempotent: a second run approves nothing new and creates no duplicates", async () => {
    await setAutopilot({ actorId: "emp_meera", on: true }, store);
    await run();
    const before = await nudges();
    const r = await run();
    expect(r.auto_approved).toBe(0);
    expect(r.created).toBe(0);
    expect((await nudges()).length).toBe(before.length);
    expect((await events()).filter((e) => e.action === "nudge.auto_approved").length).toBe(LOW_RISK.length);
  });

  it("people win: what a person dismissed or edited stays theirs; a direct Autopilot approval of a decided one is refused", async () => {
    await run(); // Autopilot off: proposals only
    const low = (await nudges()).filter((x) => autopilotClass(x).auto);
    await dismissNudge({ actorId: "emp_meera", nudgeId: low[0].id, reason: "Spoke to her" }, store);
    await editNudge({ actorId: "emp_meera", nudgeId: low[1].id, text: "Hi — a gentler reminder." }, store);
    await setAutopilot({ actorId: "emp_meera", on: true }, store);
    const res = await runAutopilot(store);
    expect(res.approved).toEqual([low[2].id]);
    const after = new Map((await nudges()).map((x) => [x.id, x]));
    expect(after.get(low[0].id)).toMatchObject({ status: "dismissed", decided_by: "emp_meera" });
    expect(after.get(low[1].id)).toMatchObject({ status: "proposed", draft_source: "edited" });
    // Racing a person: Autopilot's approval of something already decided gets the same 409 a second person would.
    await expect(approveNudge({ actorId: AUTOPILOT_ACTOR, nudgeId: low[0].id }, store, { autopilot: true })).rejects.toMatchObject({ status: 409 });
  });

  it("Autopilot can't approve an always-human proposal even if asked directly", async () => {
    await run();
    const esc = (await nudges()).find((x) => x.kind === "escalation")!;
    await expect(approveNudge({ actorId: AUTOPILOT_ACTOR, nudgeId: esc.id }, store, { autopilot: true })).rejects.toMatchObject({ status: 403 });
    expect((await nudges()).find((x) => x.id === esc.id)!.status).toBe("proposed");
  });

  it("Undo: back to Waiting, one event, by someone who may decide it; Autopilot never re-approves it", async () => {
    await setAutopilot({ actorId: "emp_meera", on: true }, store);
    await run();
    const sneha = (await nudges()).find((x) => x.reason === "overdue:emp_sneha")!;
    await expect(undoAutoApproval({ actorId: "emp_sneha", nudgeId: sneha.id }, store)).rejects.toMatchObject({ status: 403 }); // the joiner can't decide it
    await expect(undoAutoApproval({ actorId: "emp_rahul", nudgeId: sneha.id }, store)).rejects.toMatchObject({ status: 403 }); // not her manager
    await undoAutoApproval({ actorId: "emp_ananya", nudgeId: sneha.id }, store); // her manager
    expect((await nudges()).find((x) => x.id === sneha.id)).toMatchObject({ status: "proposed", decided_by: null, decided_at: null, decided_on: null });
    expect((await events()).filter((e) => e.entity_id === sneha.id && e.action === "nudge.auto_approval_undone")).toEqual([expect.objectContaining({ actor: "emp_ananya" })]);
    // A second undo, or undoing a person's decision, is refused.
    await expect(undoAutoApproval({ actorId: "emp_ananya", nudgeId: sneha.id }, store)).rejects.toMatchObject({ status: 409 });
    const esc = (await nudges()).find((x) => x.kind === "escalation")!;
    await dismissNudge({ actorId: "emp_meera", nudgeId: esc.id }, store);
    await expect(undoAutoApproval({ actorId: "emp_meera", nudgeId: esc.id }, store)).rejects.toMatchObject({ status: 409 });
    // The next run leaves it for a person.
    expect((await run()).auto_approved).toBe(0);
    expect((await nudges()).find((x) => x.id === sneha.id)!.status).toBe("proposed");
    // …and a person can still approve it the normal way.
    await approveNudge({ actorId: "emp_ananya", nudgeId: sneha.id }, store);
    expect((await nudges()).find((x) => x.id === sneha.id)).toMatchObject({ status: "sent", decided_by: "emp_ananya" });
  });

  it("a manager's run only lets Autopilot act on that manager's joiners", async () => {
    await setAutopilot({ actorId: "emp_meera", on: true }, store);
    const employees = await store.all<Employee>("employees");
    const mine = employees.filter((e) => e.role === "joiner" && e.manager_id === "emp_ananya").map((e) => e.id);
    await runAgents({ trigger: "manual", actorId: "emp_ananya", joinerIds: mine }, store, OFFLINE);
    const auto = (await nudges()).filter(isAutoApproved);
    expect(auto.length).toBeGreaterThan(0);
    expect(auto.every((x) => mine.includes(x.employee_id))).toBe(true);
  });
});

describe("Autopilot and the pre-joining pack", () => {
  it("lists every draft kind; only the untouched welcome email is low risk, and the switch's wording says so", () => {
    expect(AUTOPILOT_DRAFTS.map((r) => r.kind)).toEqual([...DRAFT_KINDS]);
    expect(AUTOPILOT_DRAFTS.filter((r) => r.auto === "low risk").map((r) => r.kind)).toEqual(["welcome_email"]);
    expect(DRAFT_KINDS.filter((k) => draftAutopilotClass({ kind: k, status: "draft" }).auto)).toEqual(["welcome_email"]);
    for (const status of ["edited", "approved", "sent"]) expect(draftAutopilotClass({ kind: "welcome_email", status }).auto, status).toBe(false);
    expect(draftAutopilotClass({ kind: "something_new", status: "draft" }).auto).toBe(false);
    expect(AUTOPILOT_COVERS).toMatch(/welcome emails to new joiners/);
    expect(AUTOPILOT_NEVER).toMatch(/manager briefs, success measures, KRAs and IT reminders always wait for a person/);
  });
});
