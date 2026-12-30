import { beforeAll, describe, expect, it, vi } from "vitest";
import { DEMO_TODAY } from "@/data/constants";
import { addDays } from "@/lib/dates";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { runAgents } from "@/lib/server/agents";
import { setClock, updateTaskStatus } from "@/lib/server/actions";
import { addJoiner, removeJoiner } from "@/lib/server/joiners";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";
import { eventSubjects, joinerEventText, viewerFor, visibleEvents } from "./eventScope";
import type { AppEvent, Snapshot } from "./types";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "LLM_PROVIDER=none", chat: () => Promise.reject(new Error("offline")) };

let mem: ReturnType<typeof freshMemory>;
let store: Store;
let snap: Snapshot;

// One realistic history, written by the real server actions: Sneha finishes a task, HR runs the agents, adds and
// removes a demo joiner, moves the date; another joiner's event and a Circle moderation are in the log too.
beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  mem = freshMemory();
  (globalThis as { __pravahMem?: unknown }).__pravahMem = mem; // the /api/state route reads this same store
  store = memoryStore(mem);
  await updateTaskStatus({ actorId: "emp_sneha", taskId: "emp_sneha__hr_project", status: "completed" }, store);
  await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
  const added = await addJoiner({ actorId: "emp_meera", name: "Live Check Demo", department: "Product", designation: "Associate Product Manager", managerId: "emp_kavya", buddyId: "emp_arjun", joiningDate: addDays(DEMO_TODAY, 3) }, store);
  await removeJoiner({ actorId: "emp_meera", employeeId: added.joiner.id }, store);
  await setClock({ actorId: "emp_meera", today: addDays(DEMO_TODAY, 1) }, store);
  await setClock({ actorId: "emp_meera", today: DEMO_TODAY }, store);
  const at = new Date().toISOString();
  await store.insert("events", [
    { id: "ev_t_aarav", actor: "emp_aarav", action: "task.status_changed", entity: "task", entity_id: "emp_aarav__survey30", before: { status: "not_started" }, after: { status: "completed", title: "30-Day Experience Survey", employee_id: "emp_aarav" }, at, source: null, on_date: DEMO_TODAY },
    { id: "ev_t_mod", actor: "emp_meera", action: "circle.hide", entity: "circle_post", entity_id: "post_x", before: { status: "visible" }, after: { status: "hidden" }, at, source: null, on_date: DEMO_TODAY },
    { id: "ev_t_note", actor: "emp_ananya", action: "feedback.added", entity: "feedback", entity_id: "fb_x", before: null, after: { kind: "manager_note", rating: 3, employee_id: "emp_sneha" }, at, source: null, on_date: DEMO_TODAY },
  ]);
  snap = await loadSnapshot(store);
});

const actions = (events: AppEvent[]) => new Set(events.map((e) => e.action));
const ADMIN = ["agents.run", "joiner.added", "joiner.removed", "clock.moved", "policy.published", "circle.hide", "circle.restore", "scenario.approved", "anon.answered", "pod.reassigned", "nudge.dismissed", "nudge.edited", "nudge.sent_simulated", "seed"];

describe("Activity is scoped to the viewer on the server", () => {
  it("the test history really has agent runs, admin actions and other people's events", () => {
    const all = actions(snap.events);
    for (const a of ["agents.run", "joiner.added", "joiner.removed", "clock.moved", "circle.hide", "task.status_changed"]) expect(all.has(a), a).toBe(true);
  });

  it("joiner: only events about their own journey — no agent runs, admin actions, moderation or other employees", () => {
    const mine = visibleEvents(snap, "emp_sneha");
    expect(mine.length).toBeGreaterThan(0);
    for (const e of mine) {
      expect(ADMIN, e.action).not.toContain(e.action);
      expect(eventSubjects(e, snap), e.action).toContain("emp_sneha");
    }
    expect(mine.some((e) => e.entity_id === "emp_sneha__hr_project")).toBe(true);
    expect(mine.some((e) => e.id === "ev_t_aarav")).toBe(false);
    expect(mine.some((e) => e.id === "ev_t_note")).toBe(false); // the manager's note about her stays with the manager
  });

  it("GET /api/state?as=<joiner> sends none of the rest to the browser (and a change stamp without content)", async () => {
    const { GET } = await import("@/app/api/state/route");
    const body = await (await GET(new Request("http://x/api/state?as=emp_sneha"))).json();
    const text = JSON.stringify(body.events);
    expect(body.events.length).toBe(visibleEvents(snap, "emp_sneha").length);
    for (const a of ADMIN) expect(text).not.toContain(`"action":"${a}"`);
    expect(text).not.toMatch(/Live Check Demo|emp_aarav|emp_meera/);
    expect(body.stamp).toBe(snap.events[0].id);
    const hr = await (await GET(new Request("http://x/api/state?as=emp_meera"))).json();
    expect(hr.events.length).toBe(snap.events.length);
    const nobody = await (await GET(new Request("http://x/api/state?as=emp_nobody"))).json();
    expect(nobody.events).toEqual([]);
  });

  it("manager: only their own joiners' events, their own actions, and agent runs that touched their joiners", () => {
    const ananya = new Set(["emp_rohan", "emp_sneha"]);
    const seen = visibleEvents(snap, "emp_ananya");
    for (const e of seen) {
      if (e.action === "agents.run" || e.actor === "emp_ananya") continue;
      expect(eventSubjects(e, snap).some((id) => ananya.has(id)), `${e.action} ${e.entity_id}`).toBe(true);
    }
    expect(seen.some((e) => e.action === "agents.run")).toBe(true); // a full run looked at her joiners
    expect(seen.some((e) => e.id === "ev_t_aarav" || e.action === "joiner.removed" || e.action === "clock.moved" || e.action === "circle.hide")).toBe(false);
    expect(seen.some((e) => e.id === "ev_t_note")).toBe(true);
    // Rahul (Aarav's manager) sees Aarav's event, not Sneha's.
    const rahul = visibleEvents(snap, "emp_rahul");
    expect(rahul.some((e) => e.id === "ev_t_aarav")).toBe(true);
    expect(rahul.some((e) => e.entity_id === "emp_sneha__hr_project")).toBe(false);
  });

  it("a scoped agent run is shown only to managers of the joiners it looked at", () => {
    const run = { id: "r", actor: "emp_meera", action: "agents.run", entity: "agent_run", entity_id: "run_scoped", before: null, after: { joiner_ids: ["emp_aarav"] }, at: "", source: null } as AppEvent;
    const s = { ...snap, events: [run] };
    expect(visibleEvents(s, "emp_rahul")).toHaveLength(1);
    expect(visibleEvents(s, "emp_ananya")).toHaveLength(0);
    expect(visibleEvents(s, "emp_aarav")).toHaveLength(0);
  });

  it("joiner wording is first person and friendly", () => {
    const e = (action: string, after: Record<string, unknown>, actor = "emp_sneha", entity_id = "emp_sneha__x") => ({ id: "e", actor, action, entity: "task", entity_id, before: null, after, at: "", source: null }) as AppEvent;
    expect(joinerEventText(e("task.status_changed", { status: "completed", title: "Business Orientation" }), snap, "emp_sneha")).toBe("You completed Business Orientation");
    expect(joinerEventText(e("quiz.attempted", { passed: false, score: 1, total: 5, acknowledged: false }), snap, "emp_sneha")).toBe("Knowledge check: 1/5 — try again when ready");
    expect(joinerEventText({ ...e("pulse.given", {}), entity: "pulse" }, snap, "emp_sneha")).toBe("Your 2-minute pulse was sent");
    expect(joinerEventText(e("task.added_by_plan_change", { title: "Buddy check-in (30 min)" }, "emp_ananya"), snap, "emp_sneha")).toBe("Your manager added Buddy check-in (30 min) to your plan");
  });

  it("the viewer is ?as=, else the dashboard's default person", () => {
    expect(viewerFor("/joiner", null)).toBe("emp_sneha");
    expect(viewerFor("/manager", null)).toBe("emp_ananya");
    expect(viewerFor("/hr", null)).toBe("emp_meera");
    expect(viewerFor("/joiner", "emp_priya")).toBe("emp_priya");
  });
});
