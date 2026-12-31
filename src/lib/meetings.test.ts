// Meetings calendar: seed integrity (progress unchanged), conflicts, postpone → ONE grouped proposal → approve / undo /
// dismiss, missed meetings, per-role scoping, the .ics file, preview mode and the reset. In-memory store, LLM off
// (except one fake model to show the LLM words only the notice body).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEMO_TODAY } from "@/data/constants";
import { buildSeed } from "@/data/seed";
import { seedSql } from "@/data/seedSql";
import { demoSeed } from "@/data/seedPayload";
import { noticeTemplate, rescheduleApprover } from "@/lib/agents/meetings";
import { meetingChange, needsOtherApprover } from "@/lib/agents/plain";
import { runAssistant } from "@/lib/assistant/run";
import { canPostponeMeeting } from "@/lib/permissions";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { runTool } from "@/lib/assistant/tools";
import { blockedByPreview } from "@/lib/client/data";
import { deferAction } from "@/lib/client/deferred";
import { addDays } from "@/lib/dates";
import { joinerSees } from "@/lib/eventScope";
import { clashesFor, findConflicts, icsFileName, isMissed, meetingIcs, meetingsAsOf, nextFreeSlot, seedMeetings, slotAt, slotOf, slotProblem, toWeekday, visibleMeetings } from "@/lib/meetings";
import { PREVIEW_COOKIE, PREVIEW_NOTE } from "@/lib/preview";
import { progress } from "@/lib/rules";
import { scopeSnapshot } from "@/lib/snapshotScope";
import { trackLlm } from "@/lib/server/ai";
import { runAgents } from "@/lib/server/agents";
import { flushAiAudit } from "@/lib/server/audit";
import { approveNudge, dismissNudge } from "@/lib/server/approvals";
import { markMeetingDone, postponeMeeting } from "@/lib/server/meetings";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";
import type { AppEvent, Employee, Meeting, Nudge, Task } from "@/lib/types";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "LLM_PROVIDER=none", chat: () => Promise.reject(new Error("offline")) };
const BRIEF = { emp_aarav: 75, emp_priya: 45, emp_rohan: 90, emp_sneha: 35, emp_kabir: 60 };

let mem: ReturnType<typeof freshMemory>;
let store: Store;
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  vi.stubEnv("LLM_PROVIDER", "none");
  mem = freshMemory();
  (globalThis as { __pravahMem?: unknown }).__pravahMem = mem;
  store = memoryStore(mem);
});
const meeting = async (id: string) => (await store.get<Meeting>("meetings", id))!;
const open = async () => (await store.all<Nudge>("nudges")).filter((n) => n.status === "proposed" && n.kind === "reschedule");
const events = async (action: string) => (await store.all<AppEvent>("events")).filter((e) => e.action === action);

describe("seed", () => {
  const s = buildSeed();
  it("leaves every task and the brief's progress exactly as they were (75 / 45 / 90 / 35 / 60)", () => {
    for (const [id, pct] of Object.entries(BRIEF)) expect(progress(s.tasks.filter((t) => t.employee_id === id)), id).toBe(pct);
  });
  it("gives each of the 5 joiners realistic first-90-day meetings, on weekdays, with real people and plan tasks", () => {
    const joiners = s.employees.filter((e) => e.role === "joiner");
    expect(joiners).toHaveLength(5);
    for (const j of joiners) {
      const mine = s.meetings.filter((m) => m.joiner_id === j.id);
      expect(new Set(mine.map((m) => m.kind))).toEqual(new Set(["hr_session", "buddy_lunch", "buddy_coffee", "team_intro", "manager_1on1", "check_in_30", "check_in_60", "check_in_90", "cohort"]));
      for (const m of mine) {
        expect(toWeekday(m.date), m.id).toBe(m.date);
        expect(m.attendee_ids[0]).toBe(j.id);
        for (const a of m.attendee_ids) expect(s.employees.some((e) => e.id === a), `${m.id} ${a}`).toBe(true);
        if (m.task_id) expect(s.tasks.some((t: Task) => t.id === m.task_id), m.task_id).toBe(true);
        expect(m.link ?? "").not.toMatch(/https?:/); // fictional rooms, never a clickable made-up site
        expect(m.status === "done").toBe(m.date < DEMO_TODAY && m.status === "done");
      }
    }
    expect(s.meetings.length).toBe(5 * 15); // 14 per joiner + the Week-4 cohort
  });
  it("one upcoming buddy coffee per buddy–joiner pair in the next two weeks: working days, no clash, no task", () => {
    const coffees = s.meetings.filter((m) => m.kind === "buddy_coffee");
    const joiners = s.employees.filter((e) => e.role === "joiner" && e.buddy_id);
    expect(coffees.map((m) => m.joiner_id).sort()).toEqual(joiners.map((j) => j.id).sort());
    for (const m of coffees) {
      const j = joiners.find((x) => x.id === m.joiner_id)!;
      expect(m.attendee_ids).toEqual([j.id, j.buddy_id]);
      expect(m.date > DEMO_TODAY && m.date <= addDays(DEMO_TODAY, 14), m.id).toBe(true);
      expect(toWeekday(m.date)).toBe(m.date);
      expect(["2026-12-25", "2027-01-01"]).not.toContain(m.date);
      expect(m).toMatchObject({ status: "scheduled", task_id: null, start_time: "16:30", end_time: "17:00" });
      expect(clashesFor(m.attendee_ids, slotOf(m), s.meetings, m.id)).toEqual([]);
    }
    expect(new Set(coffees.map((m) => m.date)).size).toBe(coffees.length); // one pair per day
    expect(s.meetings.filter((m) => isMissed(m, DEMO_TODAY)).map((m) => m.id)).toEqual(["mt_sneha_check_in_30"]); // nothing new for the agents
  });
  it("tells the demo's story: Sneha's Day-30 check-in missed, her KRA talk cancelled, Ananya double-booked on 29 Dec", () => {
    const sneha = (id: string) => s.meetings.find((m) => m.id === id)!;
    expect(isMissed(sneha("mt_sneha_check_in_30"), DEMO_TODAY)).toBe(true);
    expect(sneha("mt_sneha_check_in_30").date).toBe("2026-12-22");
    expect(sneha("mt_sneha_manager_1on1_kra").status).toBe("cancelled");
    expect(s.meetings.filter((m) => isMissed(m, DEMO_TODAY)).map((m) => m.id)).toEqual(["mt_sneha_check_in_30"]);
    expect(findConflicts(s.meetings)).toEqual([{ person: "emp_ananya", slot: { date: "2026-12-29", start: "11:30", end: "12:00" }, meeting_ids: ["mt_rohan_check_in_90", "mt_sneha_manager_1on1_d35"] }].map((c) => ({ ...c, slot: { ...c.slot, end: "12:15" } }))); // the overlap's full span
  });
  it("is in supabase/seed.sql and in the nightly reset's payload", () => {
    expect(seedSql()).toContain("insert into meetings (");
    expect(demoSeed().meetings).toHaveLength(s.meetings.length);
  });
});

describe("conflicts and new times (rules)", () => {
  const s = buildSeed();
  const m = s.meetings.find((x) => x.id === "mt_sneha_manager_1on1_d49")!;
  it("refuses weekends, the past, out-of-hours and anyone double-booked — naming who and what", () => {
    expect(slotProblem(m, slotAt(m, "2026-12-26", "15:00"), s.meetings, DEMO_TODAY, s.employees)).toBe("Pick a weekday");
    expect(slotProblem(m, slotAt(m, "2026-12-21", "15:00"), s.meetings, DEMO_TODAY, s.employees)).toBe("Pick a day from today on");
    expect(slotProblem(m, slotAt(m, "2026-12-28", "18:30"), s.meetings, DEMO_TODAY, s.employees)).toMatch(/between 09:30 and 18:30/);
    expect(slotProblem(m, slotAt(m, "2026-12-29", "11:30"), s.meetings, DEMO_TODAY, s.employees)).toMatch(/^Ananya Sharma already has “Day-90 milestone check” then \(11:30–12:15\)$/);
    expect(slotProblem(m, slotAt(m, "2026-12-30", "10:00"), s.meetings, DEMO_TODAY, s.employees)).toBeNull();
  });
  it("finds clashes only for the people in the meeting, and never with itself or a cancelled meeting", () => {
    const slot = slotOf(m);
    expect(clashesFor(m.attendee_ids, slot, s.meetings, m.id)).toEqual([]);
    expect(clashesFor(["emp_ananya"], { date: "2026-12-29", start: "11:45", end: "12:30" }, s.meetings).map((c) => c.meeting.id).sort()).toEqual(["mt_rohan_check_in_90", "mt_sneha_manager_1on1_d35"]);
    expect(clashesFor(["emp_ananya"], slotOf(s.meetings.find((x) => x.id === "mt_sneha_manager_1on1_kra")!), s.meetings)).toEqual([]);
  });
  it("the next free slot is the first working day from tomorrow at the meeting's own time if everyone's free", () => {
    const missed = s.meetings.find((x) => x.id === "mt_sneha_check_in_30")!;
    expect(nextFreeSlot(missed, s.meetings, DEMO_TODAY, s.employees)).toEqual({ date: "2026-12-24", start: "11:30", end: "12:00" });
  });
});

describe("postpone → one grouped proposal → approve", () => {
  const D49 = "mt_sneha_manager_1on1_d49";
  const ask = (actorId: string, meetingId = D49, date = "2026-12-30", start = "10:00", reason = "I'm at a client site that day") => postponeMeeting({ actorId, meetingId, date, start, reason }, store);

  it("a manager's postpone is a request; the Follow-up agent drafts ONE reschedule, for HR to approve (not her)", async () => {
    const res = await ask("emp_ananya");
    expect(res.proposal).toBeTruthy();
    const m = await meeting(D49);
    expect(m.date).toBe("2027-01-11"); // not moved yet
    expect(m.request?.slot).toEqual({ date: "2026-12-30", start: "10:00", end: "10:30" });
    const n = (await open()).find((x) => x.id === res.proposal)!;
    expect(n.agent).toBe("nudge"); // the existing Follow-up agent, no new agent
    expect(n.recipient_id).toBe("emp_meera"); // the manager asked, so HR approves
    expect(n.summary).toBe("Reschedule: Sneha's 1:1 with Ananya → Wed 30 Dec, 2 notices");
    const change = meetingChange(n)!;
    expect(change).toMatchObject({ notify: ["emp_sneha", "emp_ananya"], requested_by: "emp_ananya", why: "Postponed by Ananya Sharma: I'm at a client site that day" });
    expect(n.draft_source).toBe("template"); // AI offline → the rules' wording
    expect(n.draft_text).toBe(noticeTemplate(m, change.from, change.to, "I'm at a client site that day", false));
    expect(await events("meeting.postpone_requested")).toHaveLength(1);
  });

  it("approve moves the meeting, sends a SIMULATED notice to each attendee and records who decided — in one write", async () => {
    const { proposal } = await ask("emp_ananya", D49, "2026-12-30", "10:00", "Client visit");
    const out = await approveNudge({ actorId: "emp_meera", nudgeId: proposal! }, store);
    expect(out).toMatchObject({ status: "sent", notices: 2 });
    const m = await meeting(D49);
    expect(m).toMatchObject({ date: "2026-12-30", start_time: "10:00", end_time: "10:30", status: "postponed", request: null, rescheduled_on: DEMO_TODAY });
    expect(m.prev_slot).toEqual({ date: "2027-01-11", start: "15:00", end: "15:30" });
    const notices = await events("meeting.notice_sent_simulated");
    expect(notices.map((e) => (e.after as { to: string }).to).sort()).toEqual(["emp_ananya", "emp_sneha"]);
    for (const e of notices) {
      const a = e.after as { simulated: boolean; text: string; subject: string };
      expect(a.simulated).toBe(true);
      expect(a.subject).toBe("Moved: 1:1 with Ananya → Wed 30 Dec, 10:00");
      expect(a.text).toMatch(/Was: Mon 11 Jan, 15:00–15:30\nNow: Wed 30 Dec, 10:00–10:30/);
      expect(a.text).toContain("demo — not really sent");
    }
    expect((await store.get<Nudge>("nudges", proposal!))).toMatchObject({ status: "sent", decided_by: "emp_meera" });
    expect(await events("meeting.rescheduled")).toHaveLength(1);
  });

  it("a plan task that depends on the meeting moves with it (in the same proposal), and only after approval", async () => {
    const s = buildSeed();
    const m = s.meetings.find((x) => x.id === "mt_aarav_check_in_90")!;
    const task = s.tasks.find((t) => t.id === m.task_id)!;
    const date = toWeekday(addDays(task.due_date, 3));
    const { proposal } = await postponeMeeting({ actorId: "emp_rahul", meetingId: m.id, date, start: "14:30", reason: "Quarter close" }, store);
    const n = (await store.get<Nudge>("nudges", proposal!))!;
    expect(n.proposed_changes?.map((c) => c.op)).toEqual(["meeting", "reschedule"]);
    expect((await store.get<Task>("tasks", task.id))!.due_date).toBe(task.due_date);
    await approveNudge({ actorId: "emp_meera", nudgeId: proposal! }, store);
    const moved = (await store.get<Task>("tasks", task.id))!;
    expect(moved.due_date).toBe(date);
    expect(moved.origin).toBe("agent_plan_change");
  });

  it("undo (the 10-second window) means nothing is written at all", async () => {
    const { proposal } = await ask("emp_ananya");
    let fire: (() => void) | null = null;
    const clock = { setTimeout: (fn: () => void) => ((fire = fn), 1), clearTimeout: () => (fire = null), now: () => 0 };
    const d = deferAction(() => approveNudge({ actorId: "emp_meera", nudgeId: proposal! }, store), { clock });
    expect(d.cancel()).toBe(true);
    expect(fire).toBeNull();
    expect((await meeting(D49)).date).toBe("2027-01-11");
    expect((await store.get<Nudge>("nudges", proposal!))?.status).toBe("proposed");
    expect(await events("meeting.notice_sent_simulated")).toHaveLength(0);
  });

  it("dismiss keeps the time and clears the request", async () => {
    const { proposal } = await ask("emp_ananya");
    await dismissNudge({ actorId: "emp_meera", nudgeId: proposal!, reason: "Kept the slot" }, store);
    const m = await meeting(D49);
    expect(m.request).toBeNull();
    expect(m.date).toBe("2027-01-11");
  });

  it("refuses a double-booking (and suggests the next free time), a joiner, and a stale meeting", async () => {
    await expect(ask("emp_ananya", D49, "2026-12-29", "11:30", "Moving it")).rejects.toThrow(/Ananya Sharma already has “Day-90 milestone check” then.*The next free time for everyone: /);
    await expect(ask("emp_sneha")).rejects.toMatchObject({ status: 403 });
    await expect(ask("emp_karan")).rejects.toMatchObject({ status: 403 });
    // Approving after the meeting changed elsewhere → 409, nothing written.
    const { proposal } = await ask("emp_meera", D49, "2026-12-30", "10:00", "HR training day");
    await store.update("meetings", D49, { start_time: "15:15", end_time: "15:45" });
    await expect(approveNudge({ actorId: "emp_ananya", nudgeId: proposal! }, store)).rejects.toMatchObject({ status: 409 });
    expect((await store.get<Nudge>("nudges", proposal!))?.status).toBe("proposed");
    expect(await events("meeting.notice_sent_simulated")).toHaveLength(0);
  });
});

describe("no self-approval", () => {
  const D49 = "mt_sneha_manager_1on1_d49";
  const ask = (actorId: string) => postponeMeeting({ actorId, meetingId: D49, date: "2026-12-30", start: "10:00", reason: "Clash" }, store);
  it("the manager who asked can't approve it — it waits for HR, and her queue says so", async () => {
    const { proposal } = await ask("emp_ananya");
    await expect(approveNudge({ actorId: "emp_ananya", nudgeId: proposal! }, store)).rejects.toMatchObject({ status: 403, message: "You asked for this change, so it needs approval from HR" });
    const snap = await loadSnapshot(store, { today: null });
    const n = snap.nudges.find((x) => x.id === proposal)!;
    expect(needsOtherApprover(n, snap, snap.employees.find((e) => e.id === "emp_ananya")!)).toBe("Needs approval from HR");
    expect(needsOtherApprover(n, snap, snap.employees.find((e) => e.id === "emp_meera")!)).toBeNull();
    expect((await approveNudge({ actorId: "emp_meera", nudgeId: proposal! }, store)).status).toBe("sent");
  });
  it("if HR asked, the manager approves (HR can't)", async () => {
    const { proposal } = await ask("emp_meera");
    expect((await store.get<Nudge>("nudges", proposal!))?.recipient_id).toBe("emp_ananya");
    await expect(approveNudge({ actorId: "emp_meera", nudgeId: proposal! }, store)).rejects.toMatchObject({ status: 403, message: "You asked for this change, so it needs approval from Ananya Sharma" });
    expect((await approveNudge({ actorId: "emp_ananya", nudgeId: proposal! }, store)).status).toBe("sent");
  });
  it("the approver never equals the requester (manager → HR, HR → manager or another HR, buddy or missed → manager)", () => {
    const s = buildSeed();
    const sneha = s.employees.find((e) => e.id === "emp_sneha")!;
    expect(rescheduleApprover(sneha, "emp_ananya", s.employees)?.role).toBe("hr");
    expect(rescheduleApprover(sneha, "emp_meera", s.employees)?.id).toBe("emp_ananya");
    expect(rescheduleApprover(sneha, "emp_pooja", s.employees)?.id).toBe("emp_ananya");
    expect(rescheduleApprover(sneha, null, s.employees)?.id).toBe("emp_ananya");
    const noManager = { ...sneha, manager_id: null };
    // No manager and HR asked: only ANOTHER HR person may approve (the demo has one HR, so nobody is picked).
    expect(rescheduleApprover(noManager, "emp_meera", s.employees)?.id).not.toBe("emp_meera");
  });
});

describe("a buddy and meetings", () => {
  it("a buddy may postpone only a meeting they attend (the buddy lunch), not the manager's 1:1 — the manager approves", async () => {
    await store.update("meetings", "mt_sneha_buddy_lunch", { date: "2027-01-08", status: "scheduled", done_on: null });
    await expect(postponeMeeting({ actorId: "emp_pooja", meetingId: "mt_sneha_manager_1on1_d49", date: "2026-12-30", start: "10:00", reason: "Clash" }, store)).rejects.toMatchObject({ status: 403 });
    const { proposal } = await postponeMeeting({ actorId: "emp_pooja", meetingId: "mt_sneha_buddy_lunch", date: "2027-01-07", start: "14:30", reason: "Team offsite" }, store);
    expect((await store.get<Nudge>("nudges", proposal!))?.recipient_id).toBe("emp_ananya");
    await expect(approveNudge({ actorId: "emp_pooja", nudgeId: proposal! }, store)).rejects.toMatchObject({ status: 403 });
  });
  it("canPostponeMeeting: HR and the manager any of the joiner's meetings; the buddy only those they attend", () => {
    const s = buildSeed();
    const get = (id: string) => s.employees.find((e) => e.id === id)!;
    const sneha = get("emp_sneha");
    const oneOnOne = s.meetings.find((m) => m.id === "mt_sneha_manager_1on1_d49")!;
    const lunch = s.meetings.find((m) => m.id === "mt_sneha_buddy_lunch")!;
    expect(canPostponeMeeting(get("emp_pooja"), sneha, oneOnOne.attendee_ids)).toBe(false);
    expect(canPostponeMeeting(get("emp_pooja"), sneha, lunch.attendee_ids)).toBe(true);
    expect(canPostponeMeeting(get("emp_karan"), sneha, lunch.attendee_ids)).toBe(false); // not Sneha's buddy
    expect(canPostponeMeeting(get("emp_ananya"), sneha, oneOnOne.attendee_ids)).toBe(true);
    expect(canPostponeMeeting(get("emp_meera"), sneha, oneOnOne.attendee_ids)).toBe(true);
  });
});

describe("double-booking at approval", () => {
  const D49 = "mt_sneha_manager_1on1_d49";
  const D63 = "mt_sneha_manager_1on1_d63";
  const X = { date: "2026-12-30", start: "10:00", end: "10:30" };
  it("a second request into a slot another request already asked for is refused at request time", async () => {
    await postponeMeeting({ actorId: "emp_ananya", meetingId: D49, date: X.date, start: X.start, reason: "Client visit" }, store);
    await expect(postponeMeeting({ actorId: "emp_meera", meetingId: D63, date: X.date, start: X.start, reason: "Training" }, store)).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/^Sneha Iyer already has “1:1 with Ananya \(requested new time\)” then \(10:00–10:30\)\. The next free time for everyone: /),
    });
  });
  it("two pending requests for the same slot (forced): the first approval wins, the second is refused with 409 and writes nothing", async () => {
    const r1 = await postponeMeeting({ actorId: "emp_ananya", meetingId: D49, date: X.date, start: X.start, reason: "Client visit" }, store);
    // Bypass the request-time check, as a race would.
    await store.update("meetings", D63, { request: { slot: X, reason: "Training", by: "emp_meera", on: DEMO_TODAY } });
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    const p2 = (await open()).find((n) => n.reason === `reschedule:${D63}`)!;
    expect(p2).toBeTruthy();
    await approveNudge({ actorId: "emp_meera", nudgeId: r1.proposal! }, store);
    await expect(approveNudge({ actorId: "emp_ananya", nudgeId: p2.id }, store)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/^That time is no longer free — next free: \w{3} \d+ \w{3}, \d\d:\d\d–\d\d:\d\d$/) });
    expect((await store.get<Nudge>("nudges", p2.id))?.status).toBe("proposed");
    expect((await meeting(D63)).date).toBe("2027-01-25");
    expect((await events("meeting.notice_sent_simulated")).every((e) => (e.after as { nudge_id: string }).nudge_id === r1.proposal)).toBe(true);
    // Ananya is never double-booked (only the seeded 29 Dec clash remains).
    const all = await store.all<Meeting>("meetings");
    expect(findConflicts(all).map((c) => c.slot.date)).toEqual(["2026-12-29"]);
  });
  it("a missed meeting's proposed slot is re-checked at approval too", async () => {
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    const [n] = await open();
    expect(meetingChange(n)?.to).toEqual({ date: "2026-12-24", start: "11:30", end: "12:00" });
    await store.update("meetings", "mt_rohan_check_in_90", { date: "2026-12-24", start_time: "11:30", end_time: "12:15" }); // someone took Ananya's slot
    await expect(approveNudge({ actorId: "emp_ananya", nudgeId: n.id }, store)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/^That time is no longer free — next free: /) });
    expect((await meeting("mt_sneha_check_in_30")).date).toBe("2026-12-22");
  });
  it("the store refuses the clash inside the write itself (the last line of defence against a race)", async () => {
    const n = (await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE), (await open())[0]);
    await expect(
      store.decideReschedule({ nudgeId: n.id, expected: "proposed", patch: { status: "sent" }, events: [], meeting: { id: "mt_sneha_check_in_30", expected: { date: "2026-12-22", start: "11:30", end: "12:00" }, patch: { date: "2026-12-29", start_time: "11:30", end_time: "12:00" } } }),
    ).rejects.toThrow(/slot no longer free/);
    expect((await store.get<Nudge>("nudges", n.id))?.status).toBe("proposed");
  });
});

describe("missed meetings", () => {
  it("the Follow-up agent proposes the next free time for a missed meeting, the same grouped way", async () => {
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    const [n] = await open();
    expect(n.summary).toBe("Reschedule: Sneha's Day-30 check-in → Thu 24 Dec, 3 notices");
    expect(meetingChange(n)).toMatchObject({ to: { date: "2026-12-24", start: "11:30", end: "12:00" }, notify: ["emp_sneha", "emp_ananya", "emp_meera"] });
    expect(n.signals.items[0]).toEqual({ label: "Days since it was due", value: 1, unit: "days" });
    // A second run doesn't duplicate it.
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    expect(await open()).toHaveLength(1);
  });
  it("marking it done ends it (and the open proposal closes as no longer needed)", async () => {
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    await markMeetingDone({ actorId: "emp_ananya", meetingId: "mt_sneha_check_in_30" }, store);
    expect((await meeting("mt_sneha_check_in_30")).status).toBe("done");
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    expect(await open()).toHaveLength(0);
    await expect(markMeetingDone({ actorId: "emp_ananya", meetingId: "mt_sneha_manager_1on1_d49" }, store)).rejects.toThrow("You can mark it done on the day or after");
  });
});

describe("the LLM words only the notice body", () => {
  it("the agent's one draft call words it (logged in the AI audit); the facts in each notice come from the rules", async () => {
    const llm: LlmProvider = {
      name: "fake",
      model: "fake-1",
      available: true,
      async chat(messages) {
        const ids = [...String(messages[messages.length - 1].content).matchAll(/"id":"(d\d+)"/g)].map((m) => m[1]);
        return { content: JSON.stringify({ drafts: ids.map((id) => ({ id, text: "Quick heads-up: this check-in is moving, sorry for the shuffle — see the new time below." })) }), tool_calls: [] };
      },
    };
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, trackLlm(llm, "agents", store, 100));
    await flushAiAudit();
    const [n] = await open();
    expect(n.draft_source).toBe("llm");
    expect((mem.ai_calls as { feature: string }[]).some((r) => r.feature === "agent_draft")).toBe(true); // in the AI audit (and Langfuse) like every agent draft
    await approveNudge({ actorId: "emp_ananya", nudgeId: n.id }, store);
    const text = ((await events("meeting.notice_sent_simulated"))[0].after as { text: string }).text;
    expect(text).toContain("Quick heads-up");
    expect(text).toContain("Now: Thu 24 Dec, 11:30–12:00");
  });
});

describe("scoping (what each person receives)", () => {
  it("a joiner gets their own meetings; a manager their joiners'; a buddy only what they attend (+ buddy lunches); HR all", async () => {
    const snap = await loadSnapshot(store, { today: null });
    const ids = (viewer: string) => [...new Set(scopeSnapshot(snap, viewer).meetings.map((m) => m.joiner_id))].sort();
    expect(ids("emp_sneha")).toEqual(["emp_sneha"]);
    expect(ids("emp_ananya")).toEqual(["emp_rohan", "emp_sneha"]);
    expect(ids("emp_meera")).toEqual(["emp_aarav", "emp_kabir", "emp_priya", "emp_rohan", "emp_sneha"]);
    const karan = scopeSnapshot(snap, "emp_karan").meetings;
    expect(karan.map((m) => m.kind).sort()).toEqual(["buddy_coffee", "buddy_lunch", "team_intro"]);
    expect(karan.every((m) => m.attendee_ids.includes("emp_karan"))).toBe(true);
    for (const m of scopeSnapshot(snap, "emp_pooja").meetings) expect(["buddy_lunch", "buddy_coffee", "team_intro"], m.id).toContain(m.kind);
    expect(visibleMeetings(snap, "emp_nobody")).toEqual([]);
  });
  it("a pending change: the joiner sees only that one was requested; manager and HR see who, why and when", async () => {
    await postponeMeeting({ actorId: "emp_ananya", meetingId: "mt_sneha_manager_1on1_d49", date: "2026-12-30", start: "10:00", reason: "Client visit" }, store);
    const snap = await loadSnapshot(store, { today: null });
    const of = (viewer: string) => scopeSnapshot(snap, viewer).meetings.find((m) => m.id === "mt_sneha_manager_1on1_d49")!.request!;
    expect(of("emp_sneha")).toEqual({ slot: { date: "2027-01-11", start: "15:00", end: "15:30" }, reason: "", by: "", on: DEMO_TODAY });
    expect(of("emp_ananya")).toMatchObject({ slot: { date: "2026-12-30", start: "10:00", end: "10:30" }, reason: "Client visit", by: "emp_ananya" });
    expect(of("emp_meera").reason).toBe("Client visit");
    const sneha = snap.employees.find((e) => e.id === "emp_sneha") as Employee;
    const r = runTool("get_meetings", { focus: "all", kind: "manager_1on1" }, { snap, me: sneha }) as { meetings: { pending_move?: string }[] };
    expect(r.meetings.find((m) => m.pending_move)?.pending_move).toBe("time change requested — waiting for approval");
    expect(JSON.stringify(r)).not.toContain("Client visit");
  });
  it("Ask Pravah's meetings tool is scoped the same way, and says so for anyone out of scope", async () => {
    const snap = await loadSnapshot(store, { today: null });
    const me = (id: string) => snap.employees.find((e) => e.id === id) as Employee;
    const out = (id: string, args: object) => runTool("get_meetings", args, { snap, me: me(id) }) as { out_of_scope?: boolean; say?: string; meetings: { joiner: string; kind: string }[] };
    expect(out("emp_sneha", { employee: "Aarav" })).toMatchObject({ out_of_scope: true, say: "I can only see your own meetings — for Aarav's, ask HR.", meetings: [] });
    expect(out("emp_ananya", { employee: "Aarav" }).say).toMatch(/^I can only see your joiners' meetings and the ones you attend/);
    expect(out("emp_karan", { employee: "Aarav", kind: "check_in_30" }).say).toMatch(/^I can only see the meetings you attend/);
    expect(out("emp_karan", { focus: "all" }).meetings.map((m) => m.kind).sort()).toEqual(["Buddy coffee", "Buddy lunch", "Team intro"]);
    expect(out("emp_sneha", { focus: "all" }).meetings.every((m) => m.joiner === "Sneha Iyer")).toBe(true);
    expect(out("emp_meera", { employee: "Nobody" }).say).toBe("I couldn't find a joiner called Nobody.");
  });
  it("with AI on: an out-of-scope meeting question gets the tool's line word for word, labelled as an AI answer that checked the data", async () => {
    const snap = await loadSnapshot(store, { today: null });
    let round = 0;
    const llm: LlmProvider = {
      name: "fake",
      model: "fake-1",
      available: true,
      async chat() {
        round++;
        if (round === 1) return { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "get_meetings", arguments: JSON.stringify({ focus: "all", employee: "Aarav", kind: "check_in_30" }) } }] };
        return { content: "Your Day-30 check-in was on Tue 22 Dec.", tool_calls: [] }; // the model drifts to the asker's own meeting
      },
    };
    const r = await runAssistant("When is Aarav's 30-day check-in?", [], { snap, me: snap.employees.find((e) => e.id === "emp_sneha")! }, llm);
    expect(r).toMatchObject({ mode: "ai", answer: "I can only see your own meetings — for Aarav's, ask HR." });
    expect(r.tools.map((t) => t.name)).toEqual(["get_meetings"]);
  });
  it("a joiner sees the notice addressed to them, not the copies to others", () => {
    const e = (to: string) => ({ id: "e", actor: "emp_ananya", action: "meeting.notice_sent_simulated", entity: "meeting", entity_id: "mt_x", before: null, after: { employee_id: "emp_sneha", to }, at: "", source: null }) as AppEvent;
    expect(joinerSees(e("emp_sneha"), "emp_sneha", { tasks: [], nudges: [] })).toBe(true);
    expect(joinerSees(e("emp_ananya"), "emp_sneha", { tasks: [], nudges: [] })).toBe(false);
    expect(joinerSees({ ...e("emp_sneha"), action: "meeting.postpone_requested" }, "emp_sneha", { tasks: [], nudges: [] })).toBe(false);
  });
});

describe(".ics file", () => {
  it("is a valid RFC 5545 calendar: CRLF, folded lines, UTC times from IST, escaped text", () => {
    const s = buildSeed();
    const m = s.meetings.find((x) => x.id === "mt_sneha_check_in_30")!;
    const ics = meetingIcs(m, s.employees, new Date("2026-12-23T00:00:00Z"));
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("DTSTART:20261222T060000Z");
    expect(ics).toContain("DTEND:20261222T063000Z");
    expect(ics).toContain("UID:mt_sneha_check_in_30@pravah-onboard.example");
    expect(ics).toContain("SUMMARY:Day-30 check-in");
    expect(ics.replace(/\r\n /g, "")).toContain("with Sneha Iyer\\, Ananya Sharma\\, Meera Joshi");
    for (const line of ics.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics.split("\r\n").filter((l) => l === "BEGIN:VEVENT")).toHaveLength(1);
    expect(icsFileName(m)).toBe("day-30-check-in-2026-12-22.ics");
  });
});

describe("time slider preview", () => {
  it("meetings are shown as of the previewed day: later 'done', moves and requests haven't happened yet", () => {
    const s = buildSeed();
    const m: Meeting = { ...s.meetings.find((x) => x.id === "mt_sneha_manager_1on1_d14")!, status: "postponed", date: "2026-12-10", prev_slot: { date: "2026-12-07", start: "15:00", end: "15:30" }, rescheduled_on: "2026-12-05", request: { slot: { date: "2026-12-30", start: "10:00", end: "10:30" }, reason: "x", by: "emp_ananya", on: "2026-12-20" } };
    const early = meetingsAsOf([m], "2026-12-01")[0];
    expect(early).toMatchObject({ date: "2026-12-07", status: "scheduled", request: null, prev_slot: null });
    expect(meetingsAsOf([{ ...m, status: "done", done_on: "2026-12-10", request: null }], "2026-12-08")[0].status).toBe("scheduled");
    expect(meetingsAsOf([{ ...m, created_on: "2026-12-15" }], "2026-12-08")).toEqual([]);
  });
  it("writes are refused while previewing (server 409 with the note; the browser blocks them too)", async () => {
    const { POST } = await import("@/app/api/meetings/route");
    const req = (cookie?: string) => new Request("http://x/api/meetings", { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify({ action: "done", actorId: "emp_ananya", meetingId: "mt_sneha_check_in_30" }) });
    const res = await POST(req(`${PREVIEW_COOKIE}=2026-12-01`));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(PREVIEW_NOTE);
    expect(blockedByPreview({ preview: { clock: DEMO_TODAY } } as never, "/api/meetings")).toBe(true);
    expect((await POST(req())).status).toBe(200);
  });
});

describe("reset", () => {
  it("db:reset / the nightly reset put every meeting back as seeded", async () => {
    const { proposal } = await postponeMeeting({ actorId: "emp_ananya", meetingId: "mt_sneha_manager_1on1_d49", date: "2026-12-30", start: "10:00", reason: "Client visit" }, store);
    await approveNudge({ actorId: "emp_meera", nudgeId: proposal! }, store);
    await markMeetingDone({ actorId: "emp_ananya", meetingId: "mt_sneha_check_in_30" }, store);
    await store.resetDemo(demoSeed());
    const seeded = seedMeetings(buildSeed().employees, buildSeed().tasks, DEMO_TODAY);
    expect(await store.all<Meeting>("meetings")).toEqual(seeded);
    const snap = await loadSnapshot(store, { today: null });
    for (const [id, pct] of Object.entries(BRIEF)) expect(progress(snap.tasks.filter((t) => t.employee_id === id)), id).toBe(pct);
  });
});
