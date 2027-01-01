import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_TODAY } from "@/data/constants";
import { buildSeed, EXPECTED_PROGRESS } from "@/data/seed";
import type { ChatMessage, LlmProvider } from "@/lib/assistant/llm-types";
import { AUTOPILOT_ACTOR, AUTOPILOT_DRAFTS, draftAutopilotClass } from "@/lib/autopilot";
import { addDays, formatDate } from "@/lib/dates";
import { findConflicts } from "@/lib/meetings";
import { liveAiKeys, PLAN_AI } from "@/lib/planAi";
import { checkDraft, DRAFT_KINDS, draftId, measureLines, packFacts, PACK_SYSTEM_PROMPT, rulesDraft, type AiDraft, type DraftKind } from "@/lib/prejoinPack";
import { progress } from "@/lib/rules";
import type { AppEvent, Meeting } from "@/lib/types";
import { MINUTES_PER_TASK, summariseWork, workAssumptions } from "@/lib/workSaved";
import { runAgents } from "./server/agents";
import { runAutopilot } from "./server/autopilot";
import { addJoiner } from "./server/joiners";
import { approveDraft, confirmKra, editDraft, generatePack, listPack } from "./server/prejoinPack";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "./server/store";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "off", chat: () => Promise.reject(new Error("off")) };
/** An LLM that answers the pack prompt with `reply(kinds)` and counts its pack calls. */
function packLlm(reply: (user: string) => Record<string, string>): LlmProvider & { packCalls: number } {
  const llm = {
    name: "fake",
    model: "fake-model",
    available: true,
    packCalls: 0,
    chat: async (messages: ChatMessage[]) => {
      if (messages[0]?.content !== PACK_SYSTEM_PROMPT) return { content: "{}", tool_calls: [] };
      llm.packCalls++;
      return { content: JSON.stringify(reply(String(messages[1].content))), tool_calls: [], model: "fake-model" };
    },
  };
  return llm as LlmProvider & { packCalls: number };
}

let store: Store;
beforeEach(() => {
  store = memoryStore(freshMemory());
});
// Tara joins Product in 8 days: manager Kavya Rao, buddy Arjun Menon (all fictional).
const TARA = { actorId: "emp_meera", name: "Tara Kulkarni", department: "Product", designation: "Associate Product Manager", managerId: "emp_kavya", buddyId: "emp_arjun", joiningDate: addDays(DEMO_TODAY, 8) };
async function addTara() {
  const { joiner } = await addJoiner(TARA, store);
  return joiner;
}
const drafts = async (joinerId: string) => (await store.all<AiDraft>("ai_drafts")).filter((d) => d.joiner_id === joinerId);
const events = async (action: string) => (await store.all<AppEvent>("events")).filter((e) => e.action === action);
async function factsFor(joinerId: string) {
  const snap = await loadSnapshot(store);
  const j = snap.employees.find((e) => e.id === joinerId)!;
  return { facts: packFacts(j, snap.employees, snap.tasks, snap.meetings, snap.today), snap };
}

describe("the pack via the rules fallback (no LLM)", () => {
  it("add joiner → the whole pack: six drafts, all rules-written, all waiting for a person", async () => {
    const tara = await addTara();
    const res = await generatePack({ actorId: "agent:journey", joinerId: tara.id }, store, OFFLINE);
    expect(res.drafts.map((d) => d.kind)).toEqual([...DRAFT_KINDS]);
    expect(res.drafts.every((d) => d.generated_by === "rules" && d.status === "draft" && !d.seeded && d.model === null)).toBe(true);
    expect(res.reason).toBe("off");
    const by = Object.fromEntries(res.drafts.map((d) => [d.kind, d.content])) as Record<DraftKind, string>;
    // Welcome email: a personal Day-1 plan from the data. Its style is outcome learning's choice (Thompson sampling,
    // keyed on the new joiner's id, which has a random part), so check the style that was chosen: both carry the
    // Day-1 facts; only the detailed one has the first week.
    expect(by.welcome_email).toMatch(/^Subject: Welcome to AceVector, Tara/);
    const style = (res.drafts.find((d) => d.kind === "welcome_email")!.data as { strategy: { arm: string } }).strategy.arm;
    expect(["short", "detailed"]).toContain(style);
    for (const s of ["Hi Tara,", "09:30", "AceVector Bengaluru — reception", formatDate(TARA.joiningDate), "PAN card", "Kavya Rao", "Arjun Menon", "Meera Joshi"]) expect(by.welcome_email).toContain(s);
    if (style === "detailed") expect(by.welcome_email).toContain("Your first week:");
    else expect(by.welcome_email).not.toContain("Your first week:");
    // Manager brief: who, first week, first projects, what to watch for.
    for (const s of ["Tara Kulkarni, Associate Product Manager, Product", "First week:", "First projects to prepare:", "Interviewing 3 customers", "What to watch for:"]) expect(by.manager_brief).toContain(s);
    // Success measures: role-specific and measurable, by Day 30 / 60 / 90.
    expect(by.success_measures).toMatch(/By Day 30:[\s\S]*By Day 60:[\s\S]*By Day 90:/);
    expect(by.success_measures).toContain("Has interviewed 3 customers");
    // KRAs: 3–5, built from the measures (not yet approved).
    expect(by.kra.split("\n").filter((l) => /^\d+\. /.test(l))).toHaveLength(4);
    expect(by.kra).toContain("approve those first");
    // IT reminder: 5 days before Day 1, simulated.
    expect(by.it_readiness).toContain("Demo — not really sent");
    expect(by.it_readiness).toContain(`Prepared for ${formatDate(addDays(TARA.joiningDate, -5))}`);
    expect(await events("draft.generated")).toHaveLength(1);
  });

  it("the call slots come from the meetings engine: before Day 1, weekdays, nobody double-booked", async () => {
    const tara = await addTara();
    await generatePack({ actorId: "agent:journey", joinerId: tara.id }, store, OFFLINE);
    const calls = (await drafts(tara.id)).find((d) => d.kind === "calls")!;
    expect(calls.data!.slots!.map((s) => s.who)).toEqual(["manager", "buddy"]);
    for (const s of calls.data!.slots!) {
      expect(s.date < TARA.joiningDate && s.date >= DEMO_TODAY).toBe(true);
      expect(calls.content).toContain(`${formatDate(s.date)}, ${s.start}–${s.end}`);
    }
    // Approving books them, still without a double-booking.
    await approveDraft({ actorId: "emp_kavya", draftId: calls.id }, store);
    const meetings = await store.all<Meeting>("meetings");
    const mine = meetings.filter((m) => m.id.includes("_prejoin_"));
    expect(mine.map((m) => m.title)).toEqual(["Pre-joining hello with Kavya", "Pre-joining hello with Arjun"]);
    expect(findConflicts(meetings).filter((c) => c.meeting_ids.some((id) => id.includes("_prejoin_")))).toEqual([]);
  });

  it("every rules draft passes the same checks as an AI draft (for Tara and the five seeded joiners)", async () => {
    const tara = await addTara();
    const { snap } = await factsFor(tara.id);
    for (const j of snap.employees.filter((e) => e.role === "joiner")) {
      const f = packFacts(j, snap.employees, snap.tasks, snap.meetings, snap.today);
      for (const k of DRAFT_KINDS) if (k !== "calls") expect(checkDraft(k, rulesDraft(k, f), f, snap.employees), `${j.id} ${k}`).toEqual({ ok: true });
    }
  });
});

describe("the checks on an AI draft: no invented names, dates or times", () => {
  it("rejects a name that isn't in the data, someone from outside the pack, a date or a time that isn't in the plan", async () => {
    const tara = await addTara();
    const { facts, snap } = await factsFor(tara.id);
    const ok = rulesDraft("welcome_email", facts);
    const check = (text: string, kind: DraftKind = "welcome_email") => checkDraft(kind, text, facts, snap.employees);
    expect(check(ok)).toEqual({ ok: true });
    expect(check(ok.replace("Hi Tara,", "Hi Tara, your buddy Rohit will meet you."))).toMatchObject({ ok: false, reason: expect.stringContaining("Rohit") });
    expect(check(`${ok}\nVikram from Customer Success says hello.`)).toMatchObject({ ok: false, reason: expect.stringContaining("Vikram") });
    expect(check(`${ok}\nYour first review is on 14 Feb.`)).toMatchObject({ ok: false, reason: expect.stringContaining("02-14") });
    expect(check(`${ok}\nAlso see us on March 3.`)).toMatchObject({ ok: false, reason: expect.stringContaining("03-03") });
    expect(check(ok.replace("09:30", "10:15"))).toMatchObject({ ok: false, reason: expect.stringContaining("10:15") });
    expect(check(`${ok}\nCome at 8 am.`)).toMatchObject({ ok: false, reason: expect.stringContaining("8 am") });
    expect(check(`${ok}\nMore: https://example.com`)).toMatchObject({ ok: false, reason: "Contains a link" });
    // Words that only look like dates or names pass ("3 marketing", "with Engineering").
    expect(check(`${ok}\nYou'll work with Engineering on 3 marketing ideas.`)).toEqual({ ok: true });
    // Shape: the joiner by name, 3–5 KRAs, Day 30/60/90, the IT note.
    expect(check(ok.replace(/Tara/g, "there"))).toMatchObject({ ok: false });
    expect(check("KRAs\n1. Delivery: ship one change\n2. Quality: no bugs", "kra")).toMatchObject({ ok: false, reason: expect.stringContaining("3–5") });
    expect(check("Success measures: by Day 30 do the first thing well, then more.", "success_measures")).toMatchObject({ ok: false });
    expect(check(rulesDraft("it_readiness", facts).replace("Demo — not really sent", "sent"), "it_readiness")).toMatchObject({ ok: false });
  });

  it("an AI draft is used only if it passes; a failing one is the rules wording, and the model is recorded", async () => {
    const tara = await addTara();
    const { facts } = await factsFor(tara.id);
    const llm = packLlm(() => ({
      welcome_email: `Hi Tara!\n\nWelcome to AceVector. Day 1 is ${formatDate(TARA.joiningDate)}: arrive at 09:30 at AceVector Bengaluru — reception, ground floor. Kavya Rao is your manager and Arjun Menon your buddy.\n\nMeera Joshi`,
      manager_brief: "Tara Kulkarni (Associate Product Manager) starts soon. Her buddy Rohit will show her around on 2 Feb.",
      success_measures: rulesDraft("success_measures", facts),
      kra: "1. Discovery: 3 customer interviews\n2. Delivery: one spec shipped\n3. Metrics: one metric moved",
      it_readiness: rulesDraft("it_readiness", facts),
    }));
    const res = await generatePack({ actorId: "emp_meera", joinerId: tara.id }, store, llm);
    expect(llm.packCalls).toBe(1); // one batched call for the whole pack
    const by = Object.fromEntries(res.drafts.map((d) => [d.kind, d]));
    expect(by.welcome_email).toMatchObject({ generated_by: "llm", model: "fake-model" });
    expect(by.manager_brief).toMatchObject({ generated_by: "rules", model: null });
    expect(by.manager_brief.content).toBe(rulesDraft("manager_brief", facts));
    expect(by.kra.generated_by).toBe("llm");
    expect(by.calls.generated_by).toBe("rules"); // slots never come from a model
    expect(res.reason).toMatch(/Manager brief: Mentions "Rohit"/);
  });
});

describe("approval: a person decides; Autopilot sends only the welcome email", () => {
  it("the classification: welcome email low risk; brief, measures, KRAs, calls and IT always a person", () => {
    expect(AUTOPILOT_DRAFTS.map((r) => [r.kind, r.auto])).toEqual([
      ["welcome_email", "low risk"],
      ["manager_brief", "always a person"],
      ["success_measures", "always a person"],
      ["kra", "always a person"],
      ["calls", "always a person"],
      ["it_readiness", "always a person"],
    ]);
    expect(draftAutopilotClass({ kind: "welcome_email", status: "draft" }).auto).toBe(true);
    expect(draftAutopilotClass({ kind: "welcome_email", status: "edited" }).auto).toBe(false);
    for (const k of DRAFT_KINDS.filter((x) => x !== "welcome_email")) expect(draftAutopilotClass({ kind: k, status: "draft" }).auto, k).toBe(false);
  });

  it("with Autopilot on, the agent run sends the new joiner's welcome email (simulated) and leaves the rest for a person", async () => {
    const tara = await addTara();
    await store.upsert("app_settings", { id: 1, autopilot: true, updated_by: "emp_meera", updated_at: new Date().toISOString() });
    await generatePack({ actorId: "agent:journey", joinerId: tara.id }, store, OFFLINE);
    const r = await runAutopilot(store, { joinerIds: [tara.id] });
    expect(r.approved).toContain(draftId(tara.id, "welcome_email"));
    const by = Object.fromEntries((await drafts(tara.id)).map((d) => [d.kind, d]));
    expect(by.welcome_email).toMatchObject({ status: "sent", approved_by: AUTOPILOT_ACTOR });
    for (const k of ["manager_brief", "success_measures", "kra", "calls", "it_readiness"]) expect(by[k].status, k).toBe("draft");
    expect((await events("draft.auto_approved")).map((e) => e.entity_id)).toEqual([draftId(tara.id, "welcome_email")]);
    expect((await events("draft.sent_simulated"))[0].after).toMatchObject({ note: "Demo — not really sent" });
    // Autopilot can't be pointed at anything else.
    await expect(approveDraft({ actorId: AUTOPILOT_ACTOR, draftId: by.manager_brief.id }, store, { autopilot: true })).rejects.toThrow(/can't approve/);
  });

  it("an edited welcome email waits for a person, even with Autopilot on; Autopilot off sends nothing", async () => {
    const tara = await addTara();
    await generatePack({ actorId: "agent:journey", joinerId: tara.id }, store, OFFLINE);
    expect((await runAutopilot(store)).approved).toEqual([]); // off
    await editDraft({ actorId: "emp_meera", draftId: draftId(tara.id, "welcome_email"), content: "Hi Tara, a personal note from Meera. See you on Day 1." }, store);
    await store.upsert("app_settings", { id: 1, autopilot: true, updated_by: "emp_meera", updated_at: new Date().toISOString() });
    expect((await runAutopilot(store)).approved).toEqual([]);
    expect((await drafts(tara.id)).find((d) => d.kind === "welcome_email")!.status).toBe("edited");
  });

  it("KRAs: approved by the manager only after the success measures, then confirmed by the joiner", async () => {
    const tara = await addTara();
    await generatePack({ actorId: "agent:journey", joinerId: tara.id }, store, OFFLINE);
    const kra = draftId(tara.id, "kra");
    await expect(approveDraft({ actorId: "emp_kavya", draftId: kra }, store)).rejects.toThrow(/success measures first/);
    await expect(approveDraft({ actorId: "emp_rahul", draftId: draftId(tara.id, "success_measures") }, store)).rejects.toThrow(/Only HR or Tara's manager/);
    await approveDraft({ actorId: "emp_kavya", draftId: draftId(tara.id, "success_measures") }, store);
    // Regenerated now, the KRAs say they're built from the approved measures.
    const re = await generatePack({ actorId: "emp_kavya", joinerId: tara.id, kinds: ["kra"] }, store, OFFLINE);
    const k = re.drafts.find((d) => d.kind === "kra")!;
    expect(k.content).toContain("Built from the approved success measures.");
    for (const line of measureLines((await drafts(tara.id)).find((d) => d.kind === "success_measures")!.content).slice(-1)) expect(k.content).toContain(line);
    await expect(confirmKra({ actorId: tara.id, joinerId: tara.id }, store)).rejects.toThrow(/manager approves the KRAs first/);
    await approveDraft({ actorId: "emp_kavya", draftId: kra }, store);
    await expect(confirmKra({ actorId: "emp_kavya", joinerId: tara.id }, store)).rejects.toThrow(/Only the joiner/);
    const c = await confirmKra({ actorId: tara.id, joinerId: tara.id }, store);
    expect(c).toMatchObject({ status: "approved", approved_by: "emp_kavya", confirmed_by: tara.id });
  });

  it("who sees what: HR and the manager everything; the joiner their sent welcome email and approved KRAs; a buddy nothing", async () => {
    const tara = await addTara();
    await generatePack({ actorId: "agent:journey", joinerId: tara.id }, store, OFFLINE);
    expect((await listPack({ actorId: "emp_meera", joinerId: tara.id }, store)).drafts).toHaveLength(6);
    expect((await listPack({ actorId: "emp_kavya", joinerId: tara.id }, store)).canManage).toBe(true);
    expect((await listPack({ actorId: tara.id, joinerId: tara.id }, store)).drafts).toEqual([]);
    await approveDraft({ actorId: "emp_meera", draftId: draftId(tara.id, "welcome_email") }, store);
    expect((await listPack({ actorId: tara.id, joinerId: tara.id }, store)).drafts.map((d) => d.kind)).toEqual(["welcome_email"]);
    await expect(listPack({ actorId: "emp_arjun", joinerId: tara.id }, store)).rejects.toThrow(/for HR, the manager and the joiner/);
    await expect(listPack({ actorId: "emp_rahul", joinerId: tara.id }, store)).rejects.toThrow();
  });

  it("a sent draft is never rewritten; regenerating an approved one puts it back to draft", async () => {
    const tara = await addTara();
    await generatePack({ actorId: "agent:journey", joinerId: tara.id }, store, OFFLINE);
    await approveDraft({ actorId: "emp_meera", draftId: draftId(tara.id, "welcome_email") }, store);
    await expect(generatePack({ actorId: "emp_meera", joinerId: tara.id, kinds: ["welcome_email"] }, store, OFFLINE)).rejects.toThrow(/already sent/);
    await expect(editDraft({ actorId: "emp_meera", draftId: draftId(tara.id, "welcome_email"), content: "Changed after sending" }, store)).rejects.toThrow(/Already sent/);
    await approveDraft({ actorId: "emp_kavya", draftId: draftId(tara.id, "manager_brief") }, store);
    const re = await generatePack({ actorId: "emp_kavya", joinerId: tara.id, kinds: ["manager_brief"] }, store, OFFLINE);
    expect(re.drafts.find((d) => d.kind === "manager_brief")).toMatchObject({ status: "draft", approved_by: null });
  });
});

describe("when it runs", () => {
  it("the agent run fills the pack for a pre-Day-1 joiner; on the reset trigger it never calls the LLM", async () => {
    const tara = await addTara();
    const llm = packLlm(() => ({}));
    await runAgents({ trigger: "demo_reset", actorId: "system" }, store, llm);
    expect(llm.packCalls).toBe(0);
    expect((await drafts(tara.id)).map((d) => [d.kind, d.generated_by])).toEqual(DRAFT_KINDS.map((k) => [k, "rules"]));
    // A second run doesn't rewrite them.
    const before = await drafts(tara.id);
    await runAgents({ trigger: "new_joiner", actorId: "emp_meera", joinerIds: [tara.id] }, store, llm);
    expect(llm.packCalls).toBe(0);
    expect(await drafts(tara.id)).toEqual(before);
  });

  it("a new joiner's agent run uses the AI for their pack", async () => {
    const tara = await addTara();
    const llm = packLlm(() => ({}));
    await runAgents({ trigger: "new_joiner", actorId: "emp_meera", joinerIds: [tara.id] }, store, llm);
    expect(llm.packCalls).toBe(1);
    expect(await drafts(tara.id)).toHaveLength(6);
  });
});

describe("the seed: viewable rules-written packs, nothing else changed", () => {
  const seed = buildSeed();
  it("the five seeded joiners each have welcome email (sent), manager brief, success measures and KRAs (approved), by the rules", () => {
    expect(seed.ai_drafts).toHaveLength(20);
    expect(seed.ai_drafts.every((d) => d.seeded && d.generated_by === "rules" && d.model === null)).toBe(true);
    expect(new Set(seed.ai_drafts.map((d) => `${d.kind}:${d.status}`))).toEqual(new Set(["welcome_email:sent", "manager_brief:approved", "success_measures:approved", "kra:approved"]));
    // KRAs confirmed by the joiner where their KRA task is done (Aarav, Rohan); not yet for Priya, Sneha, Kabir.
    expect(seed.ai_drafts.filter((d) => d.kind === "kra" && d.confirmed_by).map((d) => d.joiner_id).sort()).toEqual(["emp_aarav", "emp_rohan"]);
    // Deterministic: built twice, the same.
    expect(buildSeed().ai_drafts).toEqual(seed.ai_drafts);
  });
  it("the percentages are exact and the reset's agent run still makes the same 14 proposals, with no pack call", async () => {
    for (const [id, pct] of Object.entries(EXPECTED_PROGRESS)) expect(progress(seed.tasks.filter((t) => t.employee_id === id))).toBe(pct);
    const llm = packLlm(() => ({}));
    const r = await runAgents({ trigger: "demo_reset", actorId: "system" }, store, llm);
    expect(r.created).toBe(14);
    expect(llm.packCalls).toBe(0);
    expect((await store.all<AiDraft>("ai_drafts")).length).toBe(20);
  });
});

describe("the AI column and the AI-did-this card", () => {
  it("welcome email, manager brief and the calls are live; the drafting lines are accurate", () => {
    for (const k of ["welcome_email", "manager_brief", "mgr_buddy_calls", "success_measures", "kra", "readiness"] as const) expect(liveAiKeys(), k).toContain(k);
    expect(PLAN_AI.success_measures.ai).toMatch(/Drafts 30\/60\/90-day success measures/);
    expect(PLAN_AI.kra.ai).toMatch(/approved success measures; your manager approves, you confirm/);
    expect(PLAN_AI.readiness.ai).toMatch(/IT readiness reminder 5 days before Day 1/);
  });
  it("counts the pack drafts in the last 7 real days (not the seeded ones) at their listed minutes", () => {
    const w = summariseWork({
      today: DEMO_TODAY,
      realToday: "2026-12-31",
      viewerId: "emp_meera",
      nudges: [],
      events: [
        { actor: "agent:autopilot", action: "draft.auto_approved", entity: "ai_draft", entity_id: "d1", on_date: DEMO_TODAY, at: "2026-12-31T10:00:00Z", after: null },
        { actor: "emp_meera", action: "draft.approved", entity: "ai_draft", entity_id: "d2", on_date: DEMO_TODAY, at: "2026-12-31T10:00:00Z", after: null },
      ],
      quizAttempts: [],
      anonQuestions: [],
      aiCalls: [],
      scenarios: [],
      runBands: {},
      drafts: [
        { kind: "welcome_email", created_at: "2026-12-31T09:00:00Z" },
        { kind: "manager_brief", created_at: "2026-12-30T09:00:00Z" },
        { kind: "success_measures", created_at: "2026-12-30T09:00:00Z" },
        { kind: "kra", created_at: "2026-12-30T09:00:00Z" },
        { kind: "kra", created_at: "2026-12-01T09:00:00Z" }, // outside the window
        { kind: "welcome_email", created_at: "2026-12-30T09:00:00Z", seeded: true }, // the demo seed
        { kind: "calls", created_at: "2026-12-30T09:00:00Z" }, // not a card row
      ],
    });
    expect(w.counts).toMatchObject({ welcome_email: 1, manager_brief: 1, success_measures: 1, kra: 1, auto_approved: 1 });
    expect(w.minutes).toBe(MINUTES_PER_TASK.welcome_email + MINUTES_PER_TASK.manager_brief + MINUTES_PER_TASK.success_measures + MINUTES_PER_TASK.kra + MINUTES_PER_TASK.auto_approved);
    expect(w.approvedByYou).toBe(1);
    expect(workAssumptions()).toEqual(expect.arrayContaining(["writing a joiner's personal Day-1 welcome email: 15 min", "writing a one-page brief for the hiring manager: 30 min", "drafting 30/60/90-day success measures for a role: 30 min", "turning success measures into 3–5 KRAs: 20 min"]));
  });
});
