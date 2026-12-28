// AI Control Room: every number comes from agent runs, approvals or ai_calls; empty data → empty state, not placeholders.
import { existsSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { AGENT_RULES } from "@/lib/agentRules";
import { queueGroups } from "@/lib/agents/plain";
import type { AiCallRow } from "@/lib/aiAudit";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { buildControlRoom, GUARDRAILS, hourlySpark } from "@/lib/controlRoom";
import { runAgents } from "@/lib/server/agents";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";
import type { Employee, Snapshot } from "@/lib/types";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "LLM_PROVIDER=none", chat: () => Promise.reject(new Error("offline")) };
const NOW = Date.parse("2026-12-28T12:30:00Z");
const row = (over: Partial<AiCallRow>): AiCallRow => ({ id: Math.random().toString(36), at: "2026-12-28T12:00:00Z", feature: "assistant", model: "m", prompt_version: "assistant@1", latency_ms: 500, tokens_in: 10, tokens_out: 10, cache_hit: false, outcome: "ok", reject_reason: null, fallback_reason: null, run_id: null, actor_role: "joiner", input_preview: null, output_preview: null, ...over });

let mem: ReturnType<typeof freshMemory>;
let store: Store;
const hr = (s: Snapshot) => s.employees.find((e) => e.id === "emp_meera") as Employee;

beforeEach(() => {
  mem = freshMemory();
  store = memoryStore(mem);
});

describe("AI Control Room: empty state", () => {
  it("before any run and with no AI calls: no run, idle agents with no numbers, zeros — never placeholder data", async () => {
    mem.agent_messages.length = 0;
    mem.nudges.length = 0;
    const snap = await loadSnapshot(store);
    const room = buildControlRoom(snap, hr(snap), [], NOW);
    expect(room.run).toBeNull();
    expect(room.core).toEqual({ state: "idle", label: "No runs yet" });
    expect(room.waiting).toEqual({ urgent: 0, canWait: 0, total: 0 });
    expect(room.calls).toMatchObject({ count: 0, cacheHits: 0, p50: null, fallbacks: 0, rejects: 0 });
    expect(room.calls.spark).toEqual(new Array(24).fill(0));
    expect(room.agents.map((a) => a.key)).toEqual(["risk", "journey", "nudge", "insight", "triage"]);
    for (const a of room.agents) expect(a).toMatchObject({ status: "idle", lastAt: null, value: null, alert: false });
  });
});

describe("AI Control Room: aggregation", () => {
  it("after a run (AI offline): the core is red for urgent items, each node shows its real number and the rules fallback", async () => {
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    const snap = await loadSnapshot(store);
    const me = hr(snap);
    const room = buildControlRoom(snap, me, [], NOW);
    const q = queueGroups(snap, me);
    expect(room.waiting).toEqual({ urgent: q.urgent, canWait: q.canWait, total: q.total });
    expect(room.core.state).toBe("attention");
    expect(room.core.label).toBe(`${q.urgent} urgent items waiting`);
    expect(room.run).not.toBeNull();
    expect(room.run!.mode).toBe("fallback"); // drafts used templates because the AI is off
    expect(room.run!.steps[0]).toBe("Looked at 5 joiners");

    const by = Object.fromEntries(room.agents.map((a) => [a.key, a]));
    const open = snap.nudges.filter((n) => n.status === "proposed");
    expect(by.risk).toMatchObject({ status: "ran", value: "1 joiner needs help", alert: true });
    expect(by.nudge).toMatchObject({ status: "fallback", value: `${open.filter((n) => n.agent === "nudge").length} drafts waiting` });
    expect(by.journey.value).toBe(`${open.filter((n) => n.kind === "plan_change").length} plan change${open.filter((n) => n.kind === "plan_change").length === 1 ? "" : "s"} waiting`);
    expect(by.insight.value).toMatch(/^\d+ feedback themes?$/);
    expect(by.insight.status).toBe("fallback"); // Analyst summary from rules (offline)
    for (const a of room.agents.filter((x) => x.key !== "triage")) expect(a.lastAt).not.toBeNull();
  });

  it("the core shows 'working' only while a run really has no end yet", async () => {
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    const snap = await loadSnapshot(store);
    const runId = snap.agent_messages.find((m) => (m.content as { type?: string }).type === "run_start")!.run_id;
    const unfinished = { ...snap, agent_messages: snap.agent_messages.filter((m) => !(m.run_id === runId && (m.content as { type?: string }).type === "run_end")) };
    expect(buildControlRoom(unfinished, hr(snap), [], NOW).core.state).toBe("working");
    expect(buildControlRoom(snap, hr(snap), [], NOW).core.state).not.toBe("working");
  });

  it("AI calls today: counts model calls only, median latency, fallbacks, rejects; cache hits apart; helpdesk node from its calls", async () => {
    const snap = await loadSnapshot(store);
    const calls = [
      row({ latency_ms: 100 }),
      row({ latency_ms: 300 }),
      row({ latency_ms: 900, outcome: "validated_reject", reject_reason: "bad json" }),
      row({ outcome: "fallback", fallback_reason: "timeout", latency_ms: 0 }),
      row({ cache_hit: true }),
      row({ feature: "agent_run", actor_role: "system" }),
      row({ feature: "helpdesk", at: "2026-12-28T11:10:00Z" }),
      row({ at: "2026-12-27T09:00:00Z" }), // yesterday
    ];
    const room = buildControlRoom(snap, hr(snap), calls, NOW);
    // 4 reached the model (the 0 ms fallback never did); median of 100 / 300 / 900 / 500 (ok + rejected only).
    expect(room.calls).toMatchObject({ count: 4, cacheHits: 1, fallbacks: 1, rejects: 1, day: "2026-12-28" });
    expect(room.calls.p50).toBeGreaterThanOrEqual(300);
    expect(room.calls.p50).toBeLessThanOrEqual(500);
    expect(room.calls.spark.reduce((s, n) => s + n, 0)).toBe(4); // the sparkline counts the same calls
    const triage = room.agents.find((a) => a.key === "triage")!;
    expect(triage).toMatchObject({ status: "ran", value: "1 question sorted by AI today" });
    const failed = buildControlRoom(snap, hr(snap), [row({ feature: "helpdesk", outcome: "fallback" })], NOW);
    expect(failed.agents.find((a) => a.key === "triage")!.status).toBe("fallback");
  });

  it("the 24 h sparkline buckets model calls by hour, oldest first, and drops older calls", () => {
    const spark = hourlySpark(
      [row({ at: "2026-12-28T12:05:00Z" }), row({ at: "2026-12-28T12:59:00Z" }), row({ at: "2026-12-28T11:00:00Z" }), row({ at: "2026-12-27T13:00:00Z" }), row({ at: "2026-12-27T12:00:00Z" }), row({ at: "2026-12-28T12:10:00Z", cache_hit: true })],
      NOW,
    );
    expect(spark).toHaveLength(24);
    expect(spark[23]).toBe(2); // this hour (cache hit not counted)
    expect(spark[22]).toBe(1);
    expect(spark[0]).toBe(1); // 23 h ago
    expect(spark.reduce((s, n) => s + n, 0)).toBe(4); // 24 h ago is out
  });

  it("guardrails are true: the run cap is 20 and every linked file exists", () => {
    expect(AGENT_RULES.MAX_MESSAGES).toBe(20);
    expect(GUARDRAILS.find((g) => g.text.includes("20 board messages"))).toBeTruthy();
    for (const g of GUARDRAILS) if (g.path) expect(existsSync(g.path), g.path).toBe(true);
    expect(readFileSync("src/lib/triage.ts", "utf8")).toMatch(/if \(isSafetyQuestion\(question\)\) return \{ class: "ic_route" \}/);
  });
});

describe("AI Control Room: three.js stays on /hr/ai", () => {
  it("only CoreBlob imports three, and only ControlCore loads it — dynamically, browser-only", () => {
    const core = readFileSync("src/components/controlRoom/ControlCore.tsx", "utf8");
    expect(core).toMatch(/dynamic\(\(\) => import\("\.\/CoreBlob"\), \{ ssr: false/);
    expect(core).not.toMatch(/from "three"/);
    expect(readFileSync("src/components/controlRoom/ControlRoom.tsx", "utf8")).not.toMatch(/from "three"|from "\.\/CoreBlob"/);
  });
});

describe("AI Control Room follows the theme", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const blob = readFileSync("src/components/controlRoom/CoreBlob.tsx", "utf8");
  const svg = readFileSync("src/components/controlRoom/ControlCore.tsx", "utf8");

  it("the 3D core has no hard-coded colours: it reads the theme variables and re-reads them on a theme toggle", () => {
    expect(blob).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    for (const v of ["--cr-core-a", "--cr-core-b", "--cr-core-c"]) expect(blob).toContain(`"${v}"`);
    expect(blob).not.toMatch(/--cr-red|urgent-/); // the blob itself never turns red
    expect(blob).toMatch(/attributeFilter: \["data-theme"\]/);
  });

  it("light mode uses the app's own tokens (cream card, ink lines, ink/teal core); dark mode keeps the black panel", () => {
    const light = css.slice(css.indexOf(".cr-panel {"), css.indexOf('[data-theme="dark"] .cr-panel'));
    expect(light).toMatch(/--cr-bg: var\(--surface\)/);
    expect(light).toMatch(/--cr-line-2: var\(--connector\)/);
    expect(light).toMatch(/--cr-core-a: var\(--accent\)/);
    expect(light).toMatch(/--cr-core-c: var\(--ink\)/);
    expect(light).toMatch(/--cr-node-border: 2px solid var\(--edge\)/);
    expect(css).toMatch(/\[data-theme="dark"\] \.cr-panel \{[^}]*--cr-bg: #161513/);
  });

  it("red is only for urgent: a ring around the core (3D and static), never the core itself", () => {
    expect(svg).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(svg.match(/var\(--cr-red\)/g)).toHaveLength(1);
    expect(svg).toMatch(/const ring = urgent \? "var\(--cr-red\)"/);
    expect(svg).toMatch(/state === "attention" && <span className="cr-ring"/);
    expect(css).toMatch(/\.cr-ring \{[^}]*border: 2px dashed var\(--cr-red\)/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.cr-ring \{ animation: none/);
  });
});
