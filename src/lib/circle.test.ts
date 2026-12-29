// Joiner Circle: opt-in, buddies only between opted-in joiners, area-level privacy, screening, reports, expiry,
// cohort threads, Content gaps, the Helpdesk's role-only lines, and who may see what.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { EXPECTED_PROGRESS } from "@/data/seed";
import { addDays } from "@/lib/dates";
import { buddySuggestions, CIRCLE, cohortOf, emptyProfile, isLive, looksLikeAddress, matchReason, screenPost, type CircleProfile } from "@/lib/circle";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { runAgents } from "@/lib/server/agents";
import { answerIntro, circleModeration, createPost, getCircle, moderatePost, reportPost, saveProfile, sayHi } from "@/lib/server/circle";
import { contentGaps } from "@/lib/server/insights";
import { raiseExit } from "@/lib/server/exits";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";
import { joinerSummary } from "@/lib/views";
import { POST as circlePost } from "@/app/api/circle/route";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "LLM_PROVIDER=none", chat: () => Promise.reject(new Error("offline")) };
let store: Store;
let today: string;
beforeEach(async () => {
  store = memoryStore(freshMemory());
  today = String((await store.all<{ today: string }>("app_clock"))[0].today).slice(0, 10);
});
const profile = (actorId: string, p: Partial<CircleProfile> = {}) =>
  saveProfile({ actorId, opted_in: true, area_id: null, area_text: null, commute_mode: null, hometown: null, interests: [], ...p }, store);

describe("Circle: opt-in and privacy", () => {
  it("defaults are off: no profile means hidden, and nobody sees you as a buddy", async () => {
    const c = await getCircle({ actorId: "emp_aarav" }, store);
    expect(c.profile).toEqual(emptyProfile("emp_aarav", today));
    expect(c.profile!.opted_in).toBe(false);
    await profile("emp_priya", { area_id: "mg_road" });
    expect((await getCircle({ actorId: "emp_priya" }, store)).suggestions).toEqual([]); // Aarav never opted in
    // The memory store starts empty; the table default is false too.
    expect(await store.all("circle_profiles")).toHaveLength(1);
    expect(readFileSync("supabase/migrations/017_circle.sql", "utf8")).toMatch(/opted_in boolean not null default false/);
  });

  it("buddy suggestions only between opted-in joiners, on the same area or metro line; hiding removes you at once", async () => {
    await profile("emp_aarav", { area_id: "mg_road", commute_mode: "metro", hometown: "Jaipur", interests: ["Cricket"] });
    await profile("emp_priya", { area_id: "mg_road" });
    await profile("emp_kabir", { area_id: "sushant_lok_1", commute_mode: "metro" }); // IFFCO Chowk — Yellow Line, like MG Road
    await profile("emp_sneha", { area_id: "sohna_road", commute_mode: "metro" }); // no metro line nearby
    const s = (await getCircle({ actorId: "emp_aarav" }, store)).suggestions;
    expect(s.map((x) => [x.employee.id, x.reason])).toEqual([
      ["emp_priya", "Same area: MG Road"],
      ["emp_kabir", "Same route: Yellow Line metro"],
    ]);
    // Priya hides her profile → gone from Aarav's suggestions, and she sees none.
    await profile("emp_priya", { opted_in: false, area_id: "mg_road" });
    expect((await getCircle({ actorId: "emp_aarav" }, store)).suggestions.map((x) => x.employee.id)).toEqual(["emp_kabir"]);
    expect((await getCircle({ actorId: "emp_priya" }, store)).suggestions).toEqual([]);
    // Pure: an opted-out profile never matches.
    const a = { ...emptyProfile("a", today), opted_in: true, area_id: "mg_road" };
    const b = { ...emptyProfile("b", today), opted_in: false, area_id: "mg_road" };
    expect(matchReason(a, b)).toBe("Same area: MG Road");
    expect(buddySuggestions("a", [a, b], [{ id: "b", name: "B", department: "X" }], [])).toEqual([]);
  });

  it("address-like text is blocked (profile and posts); area names pass", () => {
    for (const t of ["Flat 402, Tower B", "house no. 12 near the park", "#14 5th cross", "122002", "12 MG Road", "Tower C 1203", "2nd floor above the bakery", "call me on 98765 43210", "+91 9876543210", "me@example.com"]) expect(looksLikeAddress(t), t).toBe(true);
    for (const t of ["Looking for a flatmate near MG Road from 1 Jan", "Sector 56", "DLF Phase 3", "Sushant Lok 1", "Two rooms free, 1 Jan, girls only PG near Sikanderpur", "Jaipur"]) expect(looksLikeAddress(t), t).toBe(false);
  });

  it("the server refuses an address in a profile or a post, and stores nothing", async () => {
    await expect(profile("emp_aarav", { area_text: "Flat 402, Sector 45" })).rejects.toMatchObject({ status: 400 });
    await expect(profile("emp_aarav", { hometown: "H.No 7, Civil Lines" })).rejects.toMatchObject({ status: 400 });
    await expect(createPost({ actorId: "emp_aarav", kind: "flat", title: "Room free", body: "Room in flat 402, call 9876543210" }, store)).rejects.toThrow(/area only/);
    expect(await store.all("circle_profiles")).toEqual([]);
    expect(await store.all("circle_posts")).toEqual([]);
    // The API has no field for an address or a location, and refuses extra ones.
    const res = await circlePost(new Request("http://x/api/circle", { method: "POST", body: JSON.stringify({ action: "profile", actorId: "emp_aarav", opted_in: true, area_id: null, area_text: null, commute_mode: null, hometown: null, interests: [], lat: 28.47, lng: 77.08 }) }));
    expect(res.status).toBe(400);
    const table = readFileSync("supabase/migrations/017_circle.sql", "utf8");
    expect(table).not.toMatch(/\b(lat|lng|latitude|longitude|address|phone|geo)\b\s+(text|numeric|double|float|point)/i);
  });
});

describe("Circle: intros", () => {
  it("say hi → the other person accepts or ignores (quietly); only to suggested, opted-in buddies", async () => {
    await profile("emp_aarav", { area_id: "mg_road" });
    await expect(sayHi({ actorId: "emp_aarav", toId: "emp_priya" }, store)).rejects.toMatchObject({ status: 403 }); // Priya not opted in
    await profile("emp_priya", { area_id: "mg_road" });
    await sayHi({ actorId: "emp_aarav", toId: "emp_priya" }, store);
    await expect(sayHi({ actorId: "emp_aarav", toId: "emp_priya" }, store)).rejects.toMatchObject({ status: 409 });
    const inbox = (await getCircle({ actorId: "emp_priya" }, store)).incoming;
    expect(inbox).toEqual([expect.objectContaining({ from: expect.objectContaining({ id: "emp_aarav" }), reason: "Same area: MG Road" })]);
    await expect(answerIntro({ actorId: "emp_aarav", id: inbox[0].id, accept: true }, store)).rejects.toMatchObject({ status: 404 }); // not his to answer
    await answerIntro({ actorId: "emp_priya", id: inbox[0].id, accept: false }, store);
    // Ignored: Aarav still just sees "Said hi" (pending-looking), never "ignored".
    const mine = (await getCircle({ actorId: "emp_aarav" }, store)).suggestions[0];
    expect(mine.intro?.status).toBe("ignored");
    expect((await getCircle({ actorId: "emp_priya" }, store)).incoming).toEqual([]);
    await expect(answerIntro({ actorId: "emp_priya", id: inbox[0].id, accept: true }, store)).rejects.toMatchObject({ status: 409 });
  });
  it("rate limit: intros per day", async () => {
    await profile("emp_aarav", { area_id: "mg_road" });
    for (const id of ["emp_priya", "emp_kabir", "emp_sneha", "emp_rohan"]) await profile(id, { area_id: "mg_road" });
    for (const id of ["emp_priya", "emp_kabir", "emp_sneha"]) await sayHi({ actorId: "emp_aarav", toId: id }, store);
    // Two more intros already sent today (to people who've since left the Circle) → the 5-a-day limit is reached.
    await store.insert("circle_intros", ["emp_karan", "emp_isha"].map((to) => ({ id: `emp_aarav__${to}`, from_id: "emp_aarav", to_id: to, reason: "Same area: MG Road", status: "pending", created_on: today, decided_on: null })));
    await expect(sayHi({ actorId: "emp_aarav", toId: "emp_rohan" }, store)).rejects.toMatchObject({ status: 429 });
    await store.update("app_clock", 1, { today: addDays(today, 1) });
    await sayHi({ actorId: "emp_aarav", toId: "emp_rohan" }, store); // a new day
  });
});

describe("Circle: posts, screening, reports, expiry", () => {
  it("flat/PG posts disappear after 14 days (time travel)", async () => {
    const r = await createPost({ actorId: "emp_aarav", kind: "flat", title: "Looking for a flatmate near MG Road from 1 Jan", body: "Two-bedroom, sharing with one more. Vegetarian kitchen." }, store);
    expect(r.route).toBe("posted");
    const board = async () => (await getCircle({ actorId: "emp_priya" }, store)).board.map((p) => p.title);
    expect(await board()).toEqual(["Looking for a flatmate near MG Road from 1 Jan"]);
    await store.update("app_clock", 1, { today: addDays(today, 14) });
    expect(await board()).toHaveLength(1);
    await store.update("app_clock", 1, { today: addDays(today, 15) });
    expect(await board()).toEqual([]);
    await store.update("app_clock", 1, { today: addDays(today, -1) }); // before it was posted
    expect(await board()).toEqual([]);
    expect(isLive({ status: "visible", created_on: today, expires_on: addDays(today, 14) }, addDays(today, 15))).toBe(false);
  });

  it("report → hidden at once (until HR reviews); HR can restore or hide; reporter can't report twice", async () => {
    const r = await createPost({ actorId: "emp_aarav", kind: "flat", title: "PG near Sikanderpur", body: "One bed free in a girls' PG from 1 Jan." }, store);
    await reportPost({ actorId: "emp_priya", postId: r.id }, store);
    expect((await getCircle({ actorId: "emp_kabir" }, store)).board).toEqual([]);
    const own = (await getCircle({ actorId: "emp_aarav" }, store)).board[0];
    expect(own).toMatchObject({ mine: true, status: "hidden", hidden_reason: "Reported — hidden until HR reviews it" });
    await expect(reportPost({ actorId: "emp_priya", postId: r.id }, store)).rejects.toMatchObject({ status: 404 });
    const mod = await circleModeration({ actorId: "emp_meera" }, store);
    expect(mod.flagged).toEqual([expect.objectContaining({ id: r.id, status: "hidden", reports: 1 })]);
    await expect(moderatePost({ actorId: "emp_rahul", postId: r.id, action: "restore" }, store)).rejects.toMatchObject({ status: 403 });
    await moderatePost({ actorId: "emp_meera", postId: r.id, action: "restore" }, store);
    expect((await getCircle({ actorId: "emp_kabir" }, store)).board).toHaveLength(1);
    await moderatePost({ actorId: "emp_meera", postId: r.id, action: "hide" }, store);
    expect((await getCircle({ actorId: "emp_kabir" }, store)).board).toEqual([]);
  });

  it("POSH / harassment → hidden and routed to the Internal Committee; the poster gets the confidential routes; HR can't un-hide it", async () => {
    const r = await createPost({ actorId: "emp_priya", kind: "thread", title: "Something happened at the offsite", body: "A senior colleague keeps making comments that feel like harassment. What do I do?" }, store);
    expect(r.route).toBe("safety");
    expect(r.route === "safety" && r.safety.routes[0].label).toBe("Internal Committee (POSH)");
    expect((await getCircle({ actorId: "emp_aarav" }, store)).threads).toEqual([]);
    const mod = await circleModeration({ actorId: "emp_meera" }, store);
    expect(mod.flagged[0]).toMatchObject({ status: "ic_routed", hidden_reason: "Routed to the Internal Committee" });
    expect(mod.counts.ic).toBe(1);
    await expect(moderatePost({ actorId: "emp_meera", postId: r.id, action: "restore" }, store)).rejects.toMatchObject({ status: 409 });
    expect(screenPost("buy followers cheap, click here http://spam.example").status).not.toBe("visible");
  });

  it("rate limit: posts per day (a safety post still goes through)", async () => {
    for (let i = 0; i < CIRCLE.POSTS_PER_DAY; i++) await createPost({ actorId: "emp_aarav", kind: "flat", title: `Flatmate wanted near MG Road, post ${i + 1}`, body: "From 1 Jan, sharing with one more." }, store);
    await expect(createPost({ actorId: "emp_aarav", kind: "flat", title: "One more", body: "Another room." }, store)).rejects.toMatchObject({ status: 429 });
    expect((await createPost({ actorId: "emp_aarav", kind: "thread", title: "Need help", body: "I feel unsafe after what my lead said — is this harassment?" }, store)).route).toBe("safety");
  });

  it("cohort threads: same joining quarter only; replies; managers and buddies can't read the Circle", async () => {
    expect(cohortOf("2026-11-25")).toBe("2026-Q4");
    const t = await createPost({ actorId: "emp_aarav", kind: "thread", title: "Cab policy?", body: "Does anyone know how the late-night cab policy works?" }, store);
    await createPost({ actorId: "emp_priya", kind: "reply", body: "I think you book it before 6 pm in the transport app.", parentId: t.id }, store);
    const priya = await getCircle({ actorId: "emp_priya" }, store);
    expect(priya.cohort).toBe("2026-Q4");
    expect(priya.threads.map((x) => x.title)).toEqual(["Cab policy?"]);
    expect(priya.replies).toHaveLength(1);
    // Rohan joined in Q3: not his cohort's thread, and he can't reply into it.
    expect((await getCircle({ actorId: "emp_rohan" }, store)).threads).toEqual([]);
    await expect(createPost({ actorId: "emp_rohan", kind: "reply", body: "Hello from Q3!", parentId: t.id }, store)).rejects.toMatchObject({ status: 403 });
    await expect(getCircle({ actorId: "emp_rahul" }, store)).rejects.toMatchObject({ status: 403 });
    await expect(getCircle({ actorId: "emp_karan" }, store)).rejects.toMatchObject({ status: 403 });
    // HR sees all cohorts (moderation), picks one.
    expect((await getCircle({ actorId: "emp_meera", cohort: "2026-Q4" }, store)).threads).toHaveLength(1);
    // Someone who has left is out of the Circle.
    await raiseExit({ actorId: "emp_meera", employeeId: "emp_kabir", kind: "leaving", reason: "personal", lastDay: addDays(today, 1) }, store);
    await store.update("app_clock", 1, { today: addDays(today, 2) });
    await expect(getCircle({ actorId: "emp_kabir" }, store)).rejects.toMatchObject({ status: 403 });
  });
});

describe("Circle: the AI loop and the Helpdesk", () => {
  it("recurring thread questions feed Content gaps, counted by distinct joiners (never named)", async () => {
    const t = await createPost({ actorId: "emp_aarav", kind: "thread", title: "Cab policy", body: "How does the office cab policy work for late shifts?" }, store);
    await createPost({ actorId: "emp_priya", kind: "reply", parentId: t.id, body: "Same question — how does the cab policy work after 9 pm?" }, store);
    await createPost({ actorId: "emp_sneha", kind: "thread", title: "Cabs", body: "Is there an office cab policy for late shifts?" }, store);
    const gaps = await contentGaps({ actorId: "emp_meera" }, store, OFFLINE);
    expect(gaps.circle[0]).toMatchObject({ people: 3 });
    expect(gaps.circle[0].line).toMatch(/^3 joiners asked about “.*cab.*” in cohort threads$/i);
    expect(JSON.stringify(gaps.circle)).not.toMatch(/emp_|Aarav|Priya|Sneha/);
  });

  it("the Helpdesk's lines in the Control Room carry the role only — no person ids or names; counts in the snapshot", async () => {
    await createPost({ actorId: "emp_aarav", kind: "flat", title: "PG near Sector 56", body: "One bed free from 1 Jan." }, store);
    await createPost({ actorId: "emp_priya", kind: "thread", title: "Help", body: "My manager keeps touching my shoulder — is that harassment?" }, store);
    const s = await loadSnapshot(store);
    expect(s.circle_screens).toEqual([
      { on: today, flagged: false },
      { on: today, flagged: true },
    ]);
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    const msgs = (await store.all<{ from_agent: string; content: Record<string, unknown> }>("agent_messages")).filter((m) => m.from_agent === "triage");
    const lines = msgs.map((m) => String(m.content.text)).filter((t) => /Circle/.test(t));
    for (const m of msgs) expect(m.content.joiner_ids ?? []).toEqual([]);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const l of lines) expect(l).not.toMatch(/emp_|Aarav|Priya|Meera/);
    // Cleared after the run: the next run doesn't repeat them.
    expect((await store.all<{ board_queue: string[] }>("circle_posts")).every((p) => p.board_queue.length === 0)).toBe(true);
    // The audit trail (events) never carries the post text.
    const ev = (await store.all<{ action: string; after: unknown }>("events")).filter((e) => e.action.startsWith("circle."));
    expect(JSON.stringify(ev)).not.toMatch(/shoulder|Sector 56/);
  });

  it("brief progress is untouched by the Circle", async () => {
    await profile("emp_aarav", { area_id: "mg_road" });
    await createPost({ actorId: "emp_aarav", kind: "flat", title: "Room near MG Road", body: "From 1 Jan." }, store);
    const s = await loadSnapshot(store);
    for (const [id, want] of Object.entries(EXPECTED_PROGRESS)) expect(joinerSummary(s, s.employees.find((e) => e.id === id)!).progress).toBe(want);
  });
});
