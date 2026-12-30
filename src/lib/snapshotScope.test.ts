import { beforeAll, describe, expect, it, vi } from "vitest";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { runAgents } from "@/lib/server/agents";
import { addFeedback } from "@/lib/server/actions";
import { submitPulse } from "@/lib/server/pulse";
import { canUseTool, runTool, TOOL_SPECS } from "@/lib/assistant/tools";
import { joinerSummary } from "@/lib/views";
import { readFileSync } from "node:fs";
import { scopeSnapshot } from "./snapshotScope";
import { freshMemory, loadSnapshot, memoryStore } from "@/lib/server/store";
import type { Snapshot } from "./types";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "LLM_PROVIDER=none", chat: () => Promise.reject(new Error("offline")) };

let full: Snapshot;
type Payload = Snapshot & { stamp: string | null };
let get: (as: string) => Promise<Payload>;

// Seed + a full agent run (proposals addressed to managers and HR about joiners) + a manager note to Sneha.
beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  const mem = freshMemory();
  (globalThis as { __pravahMem?: unknown }).__pravahMem = mem; // GET /api/state reads this same store
  const store = memoryStore(mem);
  await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
  await addFeedback({ actorId: "emp_ananya", employeeId: "emp_sneha", kind: "manager_note", rating: 4, text: "Good start on the HR project." }, store);
  await submitPulse({ actorId: "emp_sneha", score: 2, blocker: "Still waiting for system access" }, store); // a pulse.given event too
  full = await loadSnapshot(store);
  const { GET } = await import("@/app/api/state/route");
  get = async (as) => (await GET(new Request(`http://x/api/state?as=${as}`))).json();
});

const PER_PERSON = ["tasks", "feedback", "quiz_attempts", "pulses", "prejoin_docs", "exits"] as const;

describe("GET /api/state is scoped per role", () => {
  it("the test data has rows for several joiners, and proposals to managers and HR about Sneha", () => {
    expect(new Set(full.tasks.map((t) => t.employee_id)).size).toBeGreaterThan(3);
    expect(new Set(full.feedback.map((f) => f.employee_id)).size).toBeGreaterThan(1);
    expect(full.quiz_attempts.length + full.pulses.length).toBeGreaterThan(0);
    expect(full.nudges.some((n) => n.employee_id === "emp_sneha" && n.recipient_role !== "joiner")).toBe(true);
    expect(full.agent_messages.length).toBeGreaterThan(0);
  });

  it("joiner: only their own rows; no proposals to their manager or HR, no agent messages, no other joiners", async () => {
    const s = await get("emp_sneha");
    for (const k of PER_PERSON) for (const r of s[k] as { employee_id: string }[]) expect(r.employee_id, k).toBe("emp_sneha");
    expect(s.tasks.length).toBe(full.tasks.filter((t) => t.employee_id === "emp_sneha").length);
    expect(s.pulses.length).toBe(full.pulses.filter((p) => p.employee_id === "emp_sneha").length);
    for (const n of s.nudges) {
      expect(n.employee_id).toBe("emp_sneha");
      expect(n.recipient_id === "emp_sneha" || n.recipient_role === "joiner").toBe(true);
    }
    expect(s.agent_messages).toEqual([]);
    expect(s.circle_screens).toEqual([]);
    const myPods = new Set(full.pods.filter((p) => p.employee_id === "emp_sneha").map((p) => p.pod_id));
    for (const p of s.pods) expect(myPods.has(p.pod_id)).toBe(true);
    // Notes written to her stay visible ("Feedback you received"); nobody else's feedback is sent.
    expect(s.feedback.some((f) => f.kind === "manager_note")).toBe(true);
    const text = JSON.stringify({ ...s, employees: [], events: [] });
    for (const other of ["emp_aarav__", "emp_priya__", "emp_rohan__", "emp_kabir__"]) expect(text).not.toContain(other);
    // Shared reference data is unchanged.
    expect(s.employees.length).toBe(full.employees.length);
    expect(s.documents.length).toBe(full.documents.length);
    expect(s.templates.length).toBe(full.templates.length);
  });

  it("manager: only their own joiners' rows, proposals and the agent lines the board shows them", async () => {
    const ananya = new Set(["emp_rohan", "emp_sneha"]);
    const s = await get("emp_ananya");
    for (const k of PER_PERSON) for (const r of s[k] as { employee_id: string; owner_id?: string | null }[]) expect(ananya.has(r.employee_id) || r.owner_id === "emp_ananya", k).toBe(true);
    expect(s.tasks.filter((t) => ananya.has(t.employee_id)).length).toBe(full.tasks.filter((t) => ananya.has(t.employee_id)).length);
    expect(s.nudges.length).toBeGreaterThan(0);
    for (const n of s.nudges) expect(ananya.has(n.employee_id)).toBe(true);
    for (const m of s.agent_messages) {
      const ids = (m.content as { joiner_ids?: string[]; audience?: string }).joiner_ids;
      expect((m.content as { audience?: string }).audience).not.toBe("hr");
      if (ids) expect(ids.some((id) => ananya.has(id))).toBe(true);
    }
    const rahul = await get("emp_rahul");
    expect(rahul.tasks.some((t) => t.employee_id === "emp_sneha")).toBe(false);
    expect(rahul.nudges.some((n) => n.employee_id === "emp_sneha")).toBe(false);
  });

  it("buddy: only the joiners they buddy; no proposals or agent lines", async () => {
    const s = await get("emp_pooja");
    for (const t of s.tasks) expect(t.employee_id === "emp_sneha" || t.employee_id === "emp_rohan" || t.owner_id === "emp_pooja").toBe(true);
    expect(s.nudges).toEqual([]);
    expect(s.agent_messages).toEqual([]);
  });

  it("buddy: never their joiners' pulses, knowledge-check attempts or others' feedback — rows or events; only the buddy notes they wrote", async () => {
    expect(full.pulses.some((p) => p.employee_id === "emp_sneha")).toBe(true);
    expect(full.events.some((e) => e.entity === "pulse" && e.actor === "emp_sneha")).toBe(true);
    const s = await get("emp_pooja");
    expect(s.pulses).toEqual([]);
    expect(s.quiz_attempts).toEqual([]);
    expect(s.feedback.every((f) => f.kind === "buddy_note" && f.author_id === "emp_pooja")).toBe(true);
    expect(s.events.filter((e) => e.entity === "pulse" || e.action.startsWith("quiz.") || (e.action === "feedback.added" && e.actor !== "emp_pooja"))).toEqual([]);
    expect(JSON.stringify(s)).not.toContain("Good start on the HR project."); // Ananya's note to Sneha
    expect(JSON.stringify(s)).not.toContain("Still waiting for system access");
    // What the buddy page shows is unchanged: their joiners' tasks (brief progress comes from tasks alone).
    for (const id of ["emp_sneha", "emp_rohan"]) {
      const j = full.employees.find((e) => e.id === id)!;
      expect(joinerSummary(s, j).progress, id).toBe(joinerSummary(full, j).progress);
    }
  });

  it("manager and HR still get pulses; their health numbers and progress are exactly as before", async () => {
    const ananya = await get("emp_ananya");
    const hr = await get("emp_meera");
    for (const id of ["emp_sneha", "emp_rohan"]) {
      expect(ananya.pulses.filter((p) => p.employee_id === id)).toEqual(full.pulses.filter((p) => p.employee_id === id));
      const j = full.employees.find((e) => e.id === id)!;
      for (const view of [ananya, hr]) {
        expect(joinerSummary(view, j).health, id).toEqual(joinerSummary(full, j).health);
        expect(joinerSummary(view, j).progress, id).toBe(joinerSummary(full, j).progress);
      }
    }
    expect(ananya.events.some((e) => e.entity === "pulse")).toBe(true);
  });

  it("Ask Pravah follows the same rule: no tool a buddy can call returns pulse scores or health", () => {
    const me = full.employees.find((e) => e.id === "emp_pooja")!;
    expect(canUseTool("buddy", "get_health")).toBe(false);
    expect(canUseTool("buddy", "get_team_status")).toBe(false);
    const args: Record<string, unknown> = { search_docs: { query: "how was your week" }, get_overdue: { scope: "team" } };
    for (const name of Object.keys(TOOL_SPECS).filter((n) => canUseTool("buddy", n))) {
      const out = JSON.stringify(runTool(name, args[name] ?? {}, { snap: full, me }));
      expect(out, name).not.toMatch(/"(score|health|pulses?|blocker)"/);
      expect(out, name).not.toContain("Still waiting for system access");
    }
  });

  it("HR: everything", async () => {
    const s = await get("emp_meera");
    for (const k of [...PER_PERSON, "nudges", "agent_messages", "pods", "events"] as const) expect((s[k] as unknown[]).length, k).toBe((full[k] as unknown[]).length);
    expect(s.stamp).toBe(full.events[0]?.id ?? null);
  });

  it("unknown person: no personal rows at all", async () => {
    const s = await get("emp_nobody");
    for (const k of [...PER_PERSON, "nudges", "agent_messages", "pods", "events"] as const) expect(s[k], k).toEqual([]);
  });
});

// /api/state and Ask Pravah must agree on what each role may know: the payload table below is the contract, and every
// tool a role may call must answer exactly the same from that payload as from the full database — so a tool can never
// return feedback, pulses or knowledge-check data the person's own /api/state doesn't carry.
describe("parity: /api/state and the assistant tools see the same feedback, pulses and knowledge checks", () => {
  const PEOPLE = { joiner: "emp_sneha", manager: "emp_ananya", buddy: "emp_pooja", hr: "emp_meera" } as const;
  type Rows = { employee_id: string; author_id?: string | null; kind?: string }[];
  const expected = (role: keyof typeof PEOPLE, table: "feedback" | "pulses" | "quiz_attempts"): Rows => {
    const rows = full[table] as unknown as Rows;
    const team = (id: string) => full.employees.find((e) => e.id === id)?.manager_id === "emp_ananya";
    if (role === "hr") return rows;
    if (role === "joiner") return rows.filter((r) => r.employee_id === "emp_sneha");
    if (role === "manager") return rows.filter((r) => team(r.employee_id));
    return table === "feedback" ? rows.filter((r) => r.kind === "buddy_note" && r.author_id === "emp_pooja" && ["emp_sneha", "emp_rohan"].includes(r.employee_id)) : [];
  };

  it("the test data has all three kinds of rows, for several joiners", () => {
    for (const t of ["feedback", "pulses", "quiz_attempts"] as const) expect(new Set((full[t] as unknown as Rows).map((r) => r.employee_id)).size, t).toBeGreaterThan(1);
  });

  it("what /api/state sends each role for feedback, pulses and knowledge checks is exactly the contract", async () => {
    for (const [role, id] of Object.entries(PEOPLE) as [keyof typeof PEOPLE, string][]) {
      const s = await get(id);
      for (const t of ["feedback", "pulses", "quiz_attempts"] as const) {
        const ids = (rows: Rows) => rows.map((r) => JSON.stringify(r)).sort();
        expect(ids(s[t] as unknown as Rows), `${role} ${t}`).toEqual(ids(expected(role, t)));
      }
    }
  });

  it("every tool a role may call answers the same from that role's /api/state payload as from the full database", () => {
    const joiners = full.employees.filter((e) => e.role === "joiner").map((e) => e.name.split(" ")[0]);
    const ARGS: unknown[] = [{}, { week: true }, { scope: "mine" }, { scope: "team" }, { scope: "org" }, { focus: "all" }, { query: "sick leave" }, { query: "How was your week" }, ...joiners.flatMap((n) => [{ employee: n }, { focus: "all", employee: n }])];
    const outcome = (name: string, args: unknown, snap: Snapshot, me: (typeof full.employees)[number]) => {
      try {
        return JSON.stringify(runTool(name, args, { snap, me }));
      } catch (e) {
        return `refused: ${(e as Error).message}`;
      }
    };
    let compared = 0;
    for (const id of Object.values(PEOPLE)) {
      const me = full.employees.find((e) => e.id === id)!;
      const scoped = scopeSnapshot(full, id);
      for (const name of Object.keys(TOOL_SPECS).filter((n) => canUseTool(me.role, n)))
        for (const args of ARGS) {
          expect(outcome(name, args, scoped, me), `${me.role} ${name} ${JSON.stringify(args)}`).toBe(outcome(name, args, full, me));
          compared++;
        }
    }
    expect(compared).toBeGreaterThan(100);
  });

  it("the assistant route hands the tools the scoped snapshot, never the full one", () => {
    expect(readFileSync("src/app/api/assistant/route.ts", "utf8")).toContain("const ctx = { snap: scopeSnapshot(snap, me.id), me };");
  });
});
