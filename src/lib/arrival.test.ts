// Arrival & relocation: the kit only for relocating / out-of-NCR joiners, well-formed Google Maps links, curated mode
// without a key (live with one, key never leaked), the arrival rule needs BOTH conditions, managers never see
// check-in times, HR's view is thresholded, Ask Pravah answers from the guide, and the brief's progress is unchanged.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { answerOffline } from "@/lib/assistant/offline";
import { AREAS, ARRIVAL, commuteText, SHORT_HOP_KM, arrivalPatterns, arrivalSignal, compareAreas, dayOneDirections, isLate, mapsDirections, mapsSearch, needsKit, OFFICE, relocationProblem, type ArrivalCheckin, type RelocationAnswer } from "@/lib/arrival";
import { simulatedCheckins } from "@/data/arrivalSeed";
import { addDays } from "@/lib/dates";
import { progress } from "@/lib/rules";
import { approveNudge } from "@/lib/server/approvals";
import { arrivalPatternsForHr, myArrivals, myRelocation, saveRelocation } from "@/lib/server/arrival";
import { runAgents } from "@/lib/server/agents";
import { addJoiner } from "@/lib/server/joiners";
import { clearMapsCacheForTests, CURATED_NOTE, guideSource } from "@/lib/server/maps";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";
import type { Employee, Nudge } from "@/lib/types";

let mem: ReturnType<typeof freshMemory>;
let store: Store;
beforeEach(() => {
  mem = freshMemory();
  store = memoryStore(mem);
  clearMapsCacheForTests();
});
const env = { ...process.env };
afterEach(() => {
  process.env = { ...env };
});
const nudges = () => mem.nudges as unknown as Nudge[];
const TIME = /\b(0?[0-9]|1[0-9]|2[0-3]):[0-5][0-9]\b/;

describe("Relocation kit", () => {
  it("appears only for joiners who relocate or join from outside Delhi NCR", async () => {
    expect(needsKit({ current_city: "Lucknow", relocating: false })).toBe(true); // out of NCR
    expect(needsKit({ current_city: "Delhi", relocating: true })).toBe(true); // relocating
    expect(needsKit({ current_city: " new  delhi ", relocating: false })).toBe(false);
    expect(needsKit({ current_city: "Gurugram", relocating: false })).toBe(false);
    expect(needsKit(null)).toBe(false); // not answered yet → the form, no kit
    expect((await myRelocation("emp_kabir", store)).kit).toBe(true);
    expect((await myRelocation("emp_aarav", store)).kit).toBe(false);
    expect((await myRelocation("emp_aarav", store)).source).toBeNull();
    await expect(myRelocation("emp_vikram", store)).rejects.toMatchObject({ status: 403 }); // a manager can't read it
    expect(relocationProblem({ current_city: "x", relocating: true })).toBeTruthy();
    expect(relocationProblem({ current_city: "Pune", relocating: true, commute_minutes: 999 })).toBeTruthy();
    expect(relocationProblem({ current_city: "Pune", relocating: false, commute_minutes: 40 })).toBeNull();
  });

  it("Google Maps links are well-formed Maps URLs (no key), and compare / Day-1 work", () => {
    for (const a of AREAS) {
      const d = new URL(mapsDirections(a.mapsQuery, OFFICE.mapsQuery, "transit"));
      expect(`${d.origin}${d.pathname}`).toBe("https://www.google.com/maps/dir/");
      expect(d.searchParams.get("api")).toBe("1");
      expect(d.searchParams.get("origin")).toBe(a.mapsQuery);
      expect(d.searchParams.get("destination")).toBe(OFFICE.mapsQuery);
      expect(d.searchParams.get("travelmode")).toBe("transit");
      expect(d.searchParams.has("key")).toBe(false);
      const s = new URL(mapsSearch(a.mapsQuery));
      expect(`${s.origin}${s.pathname}`).toBe("https://www.google.com/maps/search/");
      expect(s.searchParams.get("query")).toBe(a.mapsQuery);
    }
    const day1 = new URL(dayOneDirections(null, "driving"));
    expect(day1.searchParams.get("origin")).toBeNull(); // Maps uses the person's own location — we never ask for it
    expect(day1.searchParams.get("travelmode")).toBe("driving");
    const cmp = compareAreas(["sikanderpur", "sohna_road", "nope", "mg_road", "dlf_phase_3"]);
    expect(cmp.areas.map((a) => a.id)).toEqual(["sikanderpur", "sohna_road", "mg_road"]);
    expect(cmp.rows.find((r) => r.label === "Metro to office")!.values).toEqual(["Not needed — walk or auto", "No direct metro", "20–25 min"]);
    expect(AREAS.length).toBeGreaterThanOrEqual(5);
    expect(AREAS.length).toBeLessThanOrEqual(6);
  });

  it("no GOOGLE_MAPS_API_KEY → curated mode, said honestly; with a key → live with attribution, key never in the output", async () => {
    delete process.env.GOOGLE_MAPS_API_KEY;
    expect(await guideSource()).toEqual({ mode: "curated", note: CURATED_NOTE });
    process.env.GOOGLE_MAPS_API_KEY = "test-key-123";
    const urls: string[] = [];
    const fake = async (url: string, init?: RequestInit) => {
      urls.push(url + JSON.stringify(init?.headers ?? {}));
      if (url.includes("distancematrix")) return new Response(JSON.stringify({ status: "OK", rows: AREAS.map((_, i) => ({ elements: [{ status: "OK", duration: { value: (10 + i) * 60 } }] })) }));
      return new Response(JSON.stringify({ places: [{ displayName: { text: "Cyber City" } }] }));
    };
    const live = await guideSource({ fetch: fake as typeof fetch });
    expect(live.mode).toBe("live");
    if (live.mode === "live") {
      expect(live.attribution).toBe("Google Maps");
      expect(live.areas[0]).toMatchObject({ id: AREAS[0].id, metroMin: 10, cabMin: 10, nearestMetro: "Cyber City" });
    }
    expect(JSON.stringify(live)).not.toContain("test-key-123");
    expect(urls.some((u) => u.includes("test-key-123"))).toBe(true); // sent to Google only
    // A failing call → curated again, with the key masked out of the reason.
    clearMapsCacheForTests();
    const bad = await guideSource({ fetch: (async () => new Response(JSON.stringify({ status: "REQUEST_DENIED", error_message: "bad key test-key-123" }))) as typeof fetch });
    expect(bad.mode).toBe("curated");
    expect(JSON.stringify(bad)).not.toContain("test-key-123");
    expect(readFileSync("src/lib/server/maps.ts", "utf8")).toMatch(/^import "server-only";/m);
  });

  it("pre-joining: the Journey agent proposes a buddy call about accommodation; approving adds the buddy's task", async () => {
    const { joiner: employee } = (await addJoiner({ actorId: "emp_meera", name: "Tanvi Joshi", department: "Product", designation: "Associate Product Manager", joiningDate: addDays("2026-12-23", 10), managerId: "emp_kavya", buddyId: "emp_arjun" }, store)) as { joiner: Employee };
    await saveRelocation({ actorId: employee.id, current_city: "Jaipur", relocating: true, commute_minutes: null }, store);
    await runAgents({ trigger: "relocation", actorId: employee.id, joinerIds: [employee.id] }, store);
    const p = nudges().find((n) => n.employee_id === employee.id && n.reason === "relocation_call")!;
    expect(p).toMatchObject({ kind: "plan_change", status: "proposed", agent: "journey" });
    expect(p.proposed_changes![0]).toMatchObject({ op: "add", task: { title: "Call Tanvi before Day 1 about accommodation", owner_id: "emp_arjun", due_date: addDays("2026-12-23", 9) } });
    await approveNudge({ actorId: "emp_kavya", nudgeId: p.id }, store);
    expect((mem.tasks as unknown as { id: string }[]).some((t) => t.id === `${employee.id}__adapt_relocation_call`)).toBe(true);
    // The event records that they answered — not where they live.
    expect(JSON.stringify(mem.events)).not.toContain("Jaipur");
  });

  it("Ask Pravah answers “where should I stay near the office?” from the guide and cites it", async () => {
    const snap = await loadSnapshot(store);
    const r = answerOffline("Where should I stay near the office?", { snap, me: snap.employees.find((e) => e.id === "emp_kabir")! }, "test");
    expect(r.citations.map((c) => c.docId)).toContain("doc_relocation");
  });
});

describe("Arrival support (weeks 1–4, SIMULATED check-ins)", () => {
  const joiner = { id: "j", joining_date: "2026-12-01" };
  const today = "2026-12-18";
  const ans = (relocating: boolean, commute: number | null): RelocationAnswer => ({ id: "j", employee_id: "j", current_city: "Pune", relocating, commute_minutes: commute, answered_at: "" });
  const rows = (late: number[]) => simulatedCheckins("j", joiner.joining_date, today, late) as ArrivalCheckin[];

  it("fires only with BOTH: ≥3 late of the last 5 workdays AND (relocated recently OR a long commute)", () => {
    expect(isLate("09:45")).toBe(false);
    expect(isLate("09:46")).toBe(true);
    expect(arrivalSignal(joiner, rows([0, 1, 2]), ans(true, 20), today).fires).toBe(true); // late + relocated
    expect(arrivalSignal(joiner, rows([0, 1, 2]), ans(false, 75), today).fires).toBe(true); // late + long commute
    expect(arrivalSignal(joiner, rows([0, 1, 2]), ans(false, 30), today).fires).toBe(false); // late only
    expect(arrivalSignal(joiner, rows([0, 1]), ans(true, 90), today).fires).toBe(false); // 2 of 5 isn't enough
    expect(arrivalSignal(joiner, rows([5, 6, 7]), ans(true, 90), today).fires).toBe(false); // late, but not in the last 5
    expect(arrivalSignal(joiner, rows([0, 1, 2]), null, today).fires).toBe(false); // no answer → neither condition
    // Only weeks 1–4.
    const old = { id: "j", joining_date: addDays(today, -40) };
    expect(arrivalSignal(old, simulatedCheckins("j", old.joining_date, today, [0, 1, 2]), ans(true, 90), today).fires).toBe(false);
  });

  it("the seed: Kabir gets a supportive buddy check-in (for approval); Priya and Aarav don't; nothing has times", async () => {
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store);
    const help = nudges().filter((n) => n.reason === "arrival_help");
    expect(help.map((n) => n.employee_id)).toEqual(["emp_kabir"]);
    const k = help[0];
    expect(k).toMatchObject({ kind: "reminder", agent: "nudge", status: "proposed", recipient_id: "emp_dev" });
    expect(k.draft_text).toMatch(/support, not timings/);
    expect(k.draft_text).not.toMatch(/warning|\blate\b|lateness|penalt|deduct/i);
    // No check-in time anywhere a person reads it (summary, draft, signals, trigger) — timestamps aside.
    for (const n of help) expect(JSON.stringify({ s: n.summary, d: n.draft_text, g: n.signals })).not.toMatch(TIME);
    // Follow-up's board line in the Control Room run.
    const line = (mem.agent_messages as unknown as { from_agent: string; content: { text?: string } }[]).find((m) => m.from_agent === "nudge" && m.content.text?.startsWith("Arrival help suggested for Kabir"));
    expect(line).toBeTruthy();
  });

  it("the manager view never lists late times: no times in the snapshot or the manager's page; the API refuses managers and buddies", async () => {
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store);
    const snap = await loadSnapshot(store);
    const json = JSON.stringify(snap);
    // No arrival check-in rows or times (meeting kinds such as "check_in_30" are a different thing).
    expect(json).not.toMatch(/"check_in"\s*:/);
    expect(json).not.toContain("arrival_checkins");
    expect(json).not.toContain("simulated_hrms");
    expect(json).not.toContain('"Lucknow"'); // where a joiner lives isn't in the shared snapshot either
    await expect(myArrivals("emp_vikram", store)).rejects.toMatchObject({ status: 403 });
    await expect(myArrivals("emp_dev", store)).rejects.toMatchObject({ status: 403 });
    await expect(arrivalPatternsForHr("emp_vikram", store)).rejects.toMatchObject({ status: 403 });
    expect((await myArrivals("emp_kabir", store)).checkins.length).toBeGreaterThan(0); // the joiner sees their own
    const mgr = readFileSync("src/components/ManagerDashboard.tsx", "utf8");
    expect(mgr).not.toContain("/api/arrival");
    expect(mgr).toContain("<ArrivalHelpChip />");
    const route = readFileSync("src/app/api/arrival/route.ts", "utf8");
    expect(route).toMatch(/actor\?\.role === "hr" \? await arrivalPatternsForHr\(actorId\) : await myArrivals\(actorId\)/);
  });

  it("HR sees department patterns only, from 3 joiners in weeks 1–4 (no names, no times)", async () => {
    const mk = (id: string, department: string): Employee => ({ id, name: id, department, designation: "x", manager_id: null, buddy_id: null, joining_date: "2026-12-10", role: "joiner", email: "" });
    const sig = (fires: boolean) => ({ late: 3, of: 5, relocated: true, longCommute: false, inFirstWeeks: true, fires });
    const two = arrivalPatterns([mk("a", "Tech"), mk("b", "Tech")], { a: sig(true), b: sig(false) });
    expect(two).toEqual([{ department: "Tech", joiners: 2, shown: false, suggested: null }]);
    const three = arrivalPatterns([mk("a", "Tech"), mk("b", "Tech"), mk("c", "Tech")], { a: sig(true), b: sig(false), c: sig(false) });
    expect(three).toEqual([{ department: "Tech", joiners: 3, shown: true, suggested: 1 }]);
    const hr = await arrivalPatternsForHr("emp_meera", store);
    expect(hr.departments.every((d) => !d.shown || d.joiners >= ARRIVAL.MIN_GROUP)).toBe(true);
    expect(JSON.stringify(hr)).not.toMatch(/emp_|Kabir|Priya|Aarav/);
    expect(JSON.stringify(hr.departments)).not.toMatch(TIME);
  });

  it("the brief's progress is unchanged (75 / 45 / 90 / 35 / 60)", async () => {
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store);
    const snap = await loadSnapshot(store);
    const p = (id: string) => progress(snap.tasks.filter((t) => t.employee_id === id));
    expect([p("emp_aarav"), p("emp_priya"), p("emp_rohan"), p("emp_sneha"), p("emp_kabir")]).toEqual([75, 45, 90, 35, 60]);
  });
});

describe("Relocation kit: commute times fit the distance", () => {
  it("areas under 3 km show walk + auto/cab, never a metro time, and open walking/driving directions", () => {
    const short = AREAS.filter((a) => a.distanceKm < SHORT_HOP_KM);
    expect(short.map((a) => a.id)).toEqual(expect.arrayContaining(["dlf_phase_3", "sikanderpur"]));
    for (const a of short) {
      expect(a.commute.metro).toBeNull();
      expect(a.commute.walk).not.toBeNull();
      expect(commuteText(a)).toMatch(/walk \d+–\d+ min · auto\/cab \d+–\d+ min/);
      expect(commuteText(a)).not.toMatch(/metro/i);
      expect(a.mode).not.toBe("transit");
    }
    const dlf = AREAS.find((a) => a.id === "dlf_phase_3")!;
    expect(commuteText(dlf)).toBe("~1.9 km · walk 20–25 min · auto/cab 7–10 min");
    expect(dlf.mode).toBe("walking");
  });
  it("every time is plausible for its distance; transit only where a metro time is given", () => {
    for (const a of AREAS) {
      const [lo, hi] = a.commute.auto;
      expect(lo).toBeLessThanOrEqual(hi);
      expect(lo).toBeGreaterThanOrEqual(a.distanceKm * 2); // ≤ 30 km/h in morning traffic
      expect(hi).toBeLessThanOrEqual(a.distanceKm * 5 + 10); // not slower than a crawl
      if (a.commute.walk) expect(a.commute.walk[0]).toBeGreaterThanOrEqual(a.distanceKm * 10); // ≤ 6 km/h on foot
      if (a.commute.metro) expect(a.distanceKm).toBeGreaterThanOrEqual(SHORT_HOP_KM);
      if (a.mode === "transit") expect(a.commute.metro).not.toBeNull();
    }
  });
  it("the joiner view has no developer text — the key is only in the README", () => {
    expect(CURATED_NOTE).toBe("Typical figures from HR — live commute times aren't switched on.");
    expect(readFileSync("src/components/Arrival.tsx", "utf8")).not.toMatch(/GOOGLE_MAPS_API_KEY/);
    expect(readFileSync("src/lib/server/maps.ts", "utf8")).not.toMatch(/note: [^\n]*GOOGLE_MAPS_API_KEY/);
  });
});
