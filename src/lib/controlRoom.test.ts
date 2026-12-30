// AI Control Room: every number comes from agent runs, approvals or ai_calls; empty data → empty state, not placeholders.
import { existsSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { AGENT_RULES } from "@/lib/agentRules";
import { HEALTH_FILTERS, matchesFilter, parseHealthFilter, parseQueueFilter, QUEUE_FILTERS, queueGroups } from "@/lib/agents/plain";
import { SETUP_FEATURES, summariseCalls, type AiCallRow } from "@/lib/aiAudit";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { buildControlRoom, GUARDRAILS, hourlySpark, NODE_FILTER, nodeHref } from "@/lib/controlRoom";
import { CLOSE_DELAY, createPopoverGroup, OPEN_DELAY } from "@/lib/client/popoverGroup";
import { BODY_H, cardLook, cardPhase, CORE_PX, corePhase, countUp, dropletAt, initialTeamOpen, OPEN_MS, OPEN_SCALE, STAGE_H, TEAM_ORDER, teamLayout } from "@/lib/teamLayout";
import { slug } from "@/components/ui";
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
    expect(room.core).toMatchObject({ state: "idle", label: "No runs yet" });
    expect(room.waiting).toEqual({ urgent: 0, canWait: 0, total: 0, byAgent: {} });
    expect(room.calls).toMatchObject({ count: 0, cacheHits: 0, p50: null, fallbacks: 0, rejects: 0 });
    expect(room.calls.spark).toEqual(new Array(24).fill(0));
    expect(room.agents.map((a) => a.key)).toEqual(["risk", "journey", "nudge", "insight", "triage"]);
    for (const a of room.agents.filter((x) => x.key !== "triage")) expect(a).toMatchObject({ status: "idle", lastAt: null, value: null, alert: false });
    // Helpdesk isn't part of a run: it says when it runs, not "never ran".
    expect(room.agents.find((a) => a.key === "triage")).toMatchObject({ status: "on_demand", lastAt: null, value: "Runs when someone asks a question" });
  });
});

describe("AI Control Room: aggregation", () => {
  it("after a run (AI offline): the core is red for urgent items, each node shows its real number and the rules fallback", async () => {
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    const snap = await loadSnapshot(store);
    const me = hr(snap);
    const room = buildControlRoom(snap, me, [], NOW);
    const q = queueGroups(snap, me);
    expect(room.waiting).toMatchObject({ urgent: q.urgent, canWait: q.canWait, total: q.total });
    expect(room.core.state).toBe("attention");
    expect(room.core.label).toBe(`${q.urgent} urgent items waiting`);
    expect(room.run).not.toBeNull();
    expect(room.run!.mode).toBe("fallback"); // drafts used templates because the AI is off
    expect(room.run!.steps[0]).toBe("Looked at 5 joiners");

    const by = Object.fromEntries(room.agents.map((a) => [a.key, a]));
    const open = snap.nudges.filter((n) => n.status === "proposed");
    expect(by.risk).toMatchObject({ status: "ran", value: "1 joiner needs support", alert: true });
    expect(by.nudge).toMatchObject({ status: "fallback", value: `${open.filter((n) => n.agent === "nudge").length} drafts waiting` });
    expect(by.journey.value).toMatch(new RegExp(`^${open.filter((n) => n.agent === "journey").length} waiting · `));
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
  it("/hr stays light: the AI core card, the HR page and the app shell use the static SVG core, never three.js", () => {
    for (const f of ["src/components/AiCoreCard.tsx", "src/components/HrDashboard.tsx", "src/components/AppShell.tsx", "src/components/controlRoom/CoreStatic.tsx"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/from "three"|CoreBlob|ControlCore"/);
    }
    expect(readFileSync("src/components/AiCoreCard.tsx", "utf8")).toMatch(/from "\.\/controlRoom\/CoreStatic"/);
  });
});

describe("AI Control Room follows the theme", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const blob = readFileSync("src/components/controlRoom/CoreBlob.tsx", "utf8");
  const svg = readFileSync("src/components/controlRoom/ControlCore.tsx", "utf8") + readFileSync("src/components/controlRoom/CoreStatic.tsx", "utf8");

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
    expect(light).toMatch(/--cr-core-c: var\(--accent-text\)/); // teal only in light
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

describe("AI Control Room: labels and counts add up (fix list A)", () => {
  it("every agent that took part in the run shows that run's time — even with nothing new to say", async () => {
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    // A second run: Journey and Follow-up have nothing new, so they post no lines — but they still ran.
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    const snap = await loadSnapshot(store);
    const room = buildControlRoom(snap, hr(snap), [], NOW);
    const runEnd = room.run!.run.end!.created_at;
    for (const k of ["risk", "journey", "nudge"]) expect(room.agents.find((a) => a.key === k)!.lastAt! >= runEnd).toBe(true);
  });

  it("node waiting counts add up to the approval-queue total (and the header badge), and match the queue filters", async () => {
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    const snap = await loadSnapshot(store);
    const me = hr(snap);
    const room = buildControlRoom(snap, me, [], NOW);
    const q = queueGroups(snap, me);
    const sum = room.agents.reduce((s, a) => s + a.waiting, 0);
    expect(q.total).toBeGreaterThan(0);
    expect(sum).toBe(q.total); // = QueueBadge's number (it uses queueGroups(...).total too)
    expect(Object.values(room.waiting.byAgent).reduce((s, n) => s + n, 0)).toBe(q.total);
    // Every proposal belongs to a node with a filter, so nothing is "owned by nobody".
    for (const [key, f] of Object.entries(NODE_FILTER)) {
      const filtered = queueGroups(snap, me, f);
      expect(filtered.total).toBe(room.agents.find((a) => a.key === key)!.waiting);
      expect(filtered.all).toBe(q.total);
    }
    expect(queueGroups(snap, me, "plan-change").total + queueGroups(snap, me, "messages").total).toBe(q.total);
  });
});

describe("AI Control Room: popovers and links (B)", () => {
  it("each node's popover says what it does, what the last run looked at, found and added, and AI vs rules", async () => {
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    const snap = await loadSnapshot(store);
    const room = buildControlRoom(snap, hr(snap), [row({ feature: "agent_draft", run_id: "x" })], NOW);
    const by = Object.fromEntries(room.agents.map((a) => [a.key, a.detail]));
    for (const d of [...Object.values(by), room.core.detail]) {
      expect(d.does.length).toBeGreaterThan(20);
      expect(d.cta).toMatch(/^Open /);
      expect(d.mode).not.toBe("");
    }
    expect(by.risk).toMatchObject({ lookedAt: "Looked at 5 joiners", aiCalls: 0 });
    expect(by.risk.found.some((f) => /Sneha/.test(f))).toBe(true);
    expect(by.journey.added).toMatch(/^Added \d+ new suggestions? to the approval queue$/);
    expect(by.nudge.mode).toMatch(/^Rules fallback/); // AI offline → templates
    expect(by.nudge.aiCalls).toBe(0); // the call above belongs to another run
    expect(room.core.detail.aiCalls).toBe(0);
  });

  it("links: core → Last run; Risk → needs-help; Journey/Follow-up → filtered queue; Analyst → themes; Helpdesk → questions", () => {
    const me = { id: "emp_meera" };
    expect(nodeHref("core", me)).toBe("#last-run");
    expect(nodeHref("risk", me)).toBe("/hr?as=emp_meera&health=needs-help&section=risks-and-onboarding-health");
    expect(nodeHref("journey", me)).toBe("/hr?as=emp_meera&type=plan-change&section=approvals");
    expect(nodeHref("nudge", me)).toBe("/hr?as=emp_meera&type=messages&section=approvals");
    expect(nodeHref("insight", me)).toBe("/hr?as=emp_meera&section=ai-summary-and-interventions");
    expect(nodeHref("triage", me)).toBe("/hr?as=emp_meera&section=anonymous-questions");
    // The anchors are real section ids (slug of the Section title) in the components.
    const src = ["HrDashboard", "hr/AiTab", "AnonQuestions", "Agents", "controlRoom/ControlRoom"].map((f) => readFileSync(`src/components/${f}.tsx`, "utf8")).join("\n");
    for (const t of ["Risks & onboarding health", "AI summary & interventions", "Anonymous questions", "Last run"]) expect(src).toContain(`title="${t}"`);
    expect(slug("Risks & onboarding health")).toBe("risks-and-onboarding-health");
    expect(slug("AI summary & interventions")).toBe("ai-summary-and-interventions");
    expect(slug("Anonymous questions")).toBe("anonymous-questions");
    expect(slug("Last run")).toBe("last-run");
    expect(src).toMatch(/id="approvals"/);
  });

  it("URL filters: only known values are accepted; each filter matches its agent; the chip label is plain", () => {
    expect(parseQueueFilter("plan-change")).toBe("plan-change");
    expect(parseQueueFilter("messages")).toBe("messages");
    expect(parseQueueFilter("bogus")).toBeNull();
    expect(parseQueueFilter(null)).toBeNull();
    expect(parseHealthFilter("needs-help")).toBe("needs-help");
    expect(parseHealthFilter("x")).toBeNull();
    expect(HEALTH_FILTERS["needs-help"].band).toBe("needs_support");
    const n = (agent: string) => ({ agent }) as Parameters<typeof matchesFilter>[0];
    expect(matchesFilter(n("journey"), "plan-change")).toBe(true);
    expect(matchesFilter(n("nudge"), "plan-change")).toBe(false);
    expect(matchesFilter(n("nudge"), "messages")).toBe(true);
    expect(matchesFilter(n("nudge"), null)).toBe(true);
    expect(QUEUE_FILTERS["plan-change"].label).toBe("plan changes & 1:1s");
    // The queue and the health list show the chip with Clear (removes the param).
    const ui = readFileSync("src/components/Agents.tsx", "utf8") + readFileSync("src/components/HrDashboard.tsx", "utf8");
    expect(ui.match(/Showing: \{/g)?.length).toBe(2);
    expect(ui).toContain('next.delete("type")');
    expect(ui).toContain('next.delete("health")');
  });

  it("cards are links described by their explanation (for screen readers); Esc closes; a first tap on a phone only explains", () => {
    const ui = readFileSync("src/components/controlRoom/ControlRoom.tsx", "utf8");
    expect(ui).toContain("aria-describedby={describedBy}");
    expect(ui).toContain('describedBy={`cr-detail-${c.key}`}');
    expect(ui).toContain('id={`cr-detail-${c.key}`}');
    expect(ui).toContain("onFocus={() => group.focus(k)}");
    expect(ui).toMatch(/e\.key === "Escape" && team\.open/);
    expect(ui).toMatch(/pointer\.current === "touch" && !wasOn\.current/);
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.cr-link/);
  });
});

describe("Popovers: only one open at a time (popoverGroup)", () => {
  // A fake clock: timers run when the test advances time.
  function fakeClock() {
    let now = 0;
    let timers: { at: number; fn: () => void; id: number }[] = [];
    let n = 0;
    return {
      clock: {
        set: (fn: () => void, ms: number) => {
          const id = ++n;
          timers.push({ at: now + ms, fn, id });
          return id;
        },
        clear: (id: unknown) => {
          timers = timers.filter((t) => t.id !== id);
        },
      },
      advance(ms: number) {
        const end = now + ms;
        for (;;) {
          const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
          if (!next) break;
          timers = timers.filter((t) => t !== next);
          now = next.at;
          next.fn();
        }
        now = end;
      },
    };
  }

  it("hover Risk → core → Follow-up: each opens after the delay and replaces the last; never two at once", () => {
    const t = fakeClock();
    const g = createPopoverGroup(t.clock);
    const seen: (string | null)[] = [];
    g.subscribe((o) => seen.push(o));
    g.hoverEnter("risk");
    t.advance(OPEN_DELAY - 1);
    expect(g.open).toBeNull(); // no flash on a quick pass
    t.advance(1);
    expect(g.open).toBe("risk");
    g.hoverLeave("risk");
    g.hoverEnter("core");
    t.advance(OPEN_DELAY);
    expect(g.open).toBe("core");
    g.hoverLeave("core");
    g.hoverEnter("nudge");
    t.advance(OPEN_DELAY + CLOSE_DELAY);
    expect(g.open).toBe("nudge");
    expect(seen).toEqual(["risk", "core", "nudge"]); // one id at a time: opening one closed the other
  });

  it("sweeping across nodes quickly opens nothing; crossing the gap into the popover keeps it open", () => {
    const t = fakeClock();
    const g = createPopoverGroup(t.clock);
    for (const id of ["risk", "core", "nudge", "insight"]) {
      g.hoverEnter(id);
      t.advance(60);
      g.hoverLeave(id);
    }
    t.advance(1000);
    expect(g.open).toBeNull();
    g.hoverEnter("journey");
    t.advance(OPEN_DELAY);
    g.hoverLeave("journey"); // the gap between the card and its popover
    t.advance(CLOSE_DELAY - 50);
    g.hoverEnter("journey"); // now over the popover (part of the same node)
    t.advance(1000);
    expect(g.open).toBe("journey");
    g.hoverLeave("journey");
    t.advance(CLOSE_DELAY);
    expect(g.open).toBeNull();
  });

  it("keyboard focus opens only that one at once; Esc / tap outside closes; taps switch, the second tap on the same one navigates", () => {
    const t = fakeClock();
    const g = createPopoverGroup(t.clock);
    g.focus("risk");
    expect(g.open).toBe("risk");
    g.focus("journey");
    expect(g.open).toBe("journey");
    g.close();
    expect(g.open).toBeNull();
    expect(g.tap("nudge")).toBe(false); // first tap: open, don't navigate
    expect(g.open).toBe("nudge");
    expect(g.tap("insight")).toBe(false); // another: switch
    expect(g.open).toBe("insight");
    expect(g.tap("insight")).toBe(true); // already open: the link may go
    g.blur("insight");
    expect(g.open).toBeNull();
    // A pending hover never reopens something after a focus moved on.
    g.hoverEnter("risk");
    g.focus("core");
    t.advance(1000);
    expect(g.open).toBe("core");
  });
});

describe("Agent cards (Nothing-style face) from the same real numbers", () => {
  it("hero number, label and breakdown match the node's value; LED/alert red only for urgent items", async () => {
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    const snap = await loadSnapshot(store);
    const me = hr(snap);
    const room = buildControlRoom(snap, me, [], NOW);
    const by = Object.fromEntries(room.agents.map((a) => [a.key, a]));
    expect(by.journey.hero).toBe(by.journey.waiting);
    expect(by.nudge.hero).toBe(by.nudge.waiting);
    expect(by.journey.breakdown).toMatch(/plan change|1:1/);
    expect(by.journey.breakdown).not.toContain("waiting"); // never repeats the hero line
    expect(by.nudge.breakdown).toBe(`${by.nudge.urgent} urgent · ${by.nudge.waiting - by.nudge.urgent} can wait`);
    expect(by.nudge.urgent).toBe(queueGroups(snap, me, "messages").urgent);
    expect(by.risk.hero).toBe(1);
    expect(by.risk.unit).toBe("joiner needs support");
    for (const a of room.agents) expect(a.alert).toBe(a.urgent > 0);
    expect(by.triage).toMatchObject({ hero: 0, unit: "sorted by AI today", breakdown: "Runs when a question or Circle post is sent · Circle: 0 posts screened, 0 flagged", value: "Runs when someone asks a question", alert: false });
  });
});

describe("AI Control Room visual polish", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const ui = readFileSync("src/components/controlRoom/ControlRoom.tsx", "utf8");
  const blob = readFileSync("src/components/controlRoom/CoreBlob.tsx", "utf8");
  const svg = readFileSync("src/components/controlRoom/ControlCore.tsx", "utf8") + readFileSync("src/components/controlRoom/CoreStatic.tsx", "utf8");
  it("the core is the original organic blob in both themes (flowing surface, wire shell, dot sphere): teal in light, light wire in dark", () => {
    const light = css.slice(css.indexOf(".cr-panel {"), css.indexOf('[data-theme="dark"] .cr-panel'));
    const dark = css.slice(css.indexOf('[data-theme="dark"] .cr-panel'));
    expect(light).toMatch(/--cr-core-mesh-opacity: 1;/);
    expect(light).toMatch(/--cr-core-wire: var\(--accent\)/);
    expect(light.match(/--cr-core-wire-detail: (\d+)/)![1]).toBe(dark.match(/--cr-core-wire-detail: (\d+)/)![1]);
    expect(light).toMatch(/--cr-core-glow: var\(--accent\)/);
    expect(light).toMatch(/--cr-core-halo-kind: sphere/);
    expect(dark).toMatch(/--cr-core-halo-kind: sphere/);
    expect(dark).toMatch(/--cr-core-mesh-opacity: 1;/);
    expect(dark).toMatch(/--cr-core-glow-opacity: 0\.\d+/);
    for (const v of ["--cr-core-wire", "--cr-core-glow", "--cr-core-halo", "--cr-core-wire-detail", "--cr-core-mesh-opacity"]) expect(blob).toContain(`"${v}"`);
    for (const v of ["--cr-core-wire", "--cr-core-glow", "--cr-core-halo"]) expect(svg).toContain(`var(${v})`); // the reduced-motion drawing matches
  });
  it("ports at both ends of every line; travelling dots only while a run is real, never with reduced motion", () => {
    expect(ui).toMatch(/<circle cx=\{ln\.from\.x\} cy=\{ln\.from\.y\} r=\{4\}/);
    expect(ui).toMatch(/<circle cx=\{ln\.to\.x\} cy=\{ln\.to\.y\} r=\{4\}/);
    expect(ui).toMatch(/!reduced &&\s*k !== "core" &&\s*phases\[k\]/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.cr-travel \{\s*display: none/);
  });
  it("the 3D core never takes a negative time step (a negative step made the easing run away into a filled square)", () => {
    expect(blob).toMatch(/const dt = Math\.min\(0\.1, Math\.max\(0, \(now - last\) \/ 1000\)\)/);
  });
  it("header strip shows AI calls today and the median latency from the same data as the panel", () => {
    expect(ui).toMatch(/AI calls today <b[^>]*>\{dim\(String\(room\.calls\.count\)\)\}/);
    expect(ui).toMatch(/Median <b[^>]*>\{dim\(msText\(room\.calls\.p50\)\)\}/);
  });
});

describe("Loading states keep the final layout (C)", () => {
  it("the shell keeps the 'On this page' column while loading and before the sections are scanned", () => {
    const shell = readFileSync("src/components/AppShell.tsx", "utf8");
    const nav = readFileSync("src/components/PageNav.tsx", "utf8");
    // One grid constant per layout, used by both the loading and the loaded shell.
    expect(shell).toContain('const PAGE_GRID = "xl:grid xl:grid-cols-[11.5rem_minmax(0,1fr)] xl:gap-6";');
    expect(shell.match(/className=\{PAGE_GRID\}|sideNav \? SIDEBAR_GRID : PAGE_GRID/g)?.length).toBe(2);
    expect(shell).toContain("<SectionNavPlaceholder chips={!noChips} />");
    // HR / manager: the loading state already shows the sidebar column (same width as the loaded page), and /demo
    // panes the "Sections" bar.
    expect(shell).toContain("{sideNav ? <Side snap={null} me={me} /> : <SectionNavPlaceholder chips={!noChips} />}");
    expect(shell).toContain("{sideNav && <Side snap={null} me={me} compact />}");
    expect(shell.match(/className=\{SIDEBAR_GRID\}/g)?.length).toBe(1);
    expect(nav).toContain("return <SectionNavPlaceholder");
    expect(nav).not.toMatch(/items\.length < 4\) return null/);
  });
  it("/hr/ai's loading state is the page itself: same header and the Control Room skeleton (same component, both layouts)", () => {
    const audit = readFileSync("src/components/AiAudit.tsx", "utf8");
    expect(audit).toMatch(/loading=\{<AuditFrame/);
    expect(audit).toContain("<ControlRoomSkeleton />");
    const cr = readFileSync("src/components/controlRoom/ControlRoom.tsx", "utf8");
    expect(cr).toMatch(/export function ControlRoomSkeleton[\s\S]*<CorePanel[\s\S]*?err={null} skeleton \/>/);
  });
});

describe("The AI team lives inside the core (open / close)", () => {
  const ui = readFileSync("src/components/controlRoom/ControlRoom.tsx", "utf8");
  const css = readFileSync("src/app/globals.css", "utf8");
  const WIDTHS = [760, 1033, 1193, 1233]; // stage widths at 1024 / 1280 / 1440 / 1920 px windows

  it("open / closed: ?team=open wins, then this session's choice, else closed; blocked storage → closed", () => {
    expect(initialTeamOpen("?team=open", () => null)).toBe(true);
    expect(initialTeamOpen("?as=emp_meera&team=open", () => "0")).toBe(true);
    expect(initialTeamOpen("?team=closed", () => "1")).toBe(false);
    expect(initialTeamOpen("", () => "1")).toBe(true);
    expect(initialTeamOpen("", () => "0")).toBe(false);
    expect(initialTeamOpen("", () => null)).toBe(false);
    expect(
      initialTeamOpen("", () => {
        throw new Error("SecurityError");
      }),
    ).toBe(false);
    // Remembered with sessionStorage inside try/catch; the core is a real button with aria-expanded and a clear label.
    expect(ui).toMatch(/try \{\s*window\.sessionStorage\.setItem\(TEAM_STORAGE_KEY/);
    expect(ui).toContain("aria-expanded={open}");
    expect(ui).toContain("`Open the AI team (${room.team.length} agents)`");
    expect(ui).toContain('"Close the AI team"');
  });

  it("Esc closes the team (and puts focus back on the core)", () => {
    expect(ui).toMatch(/e\.key === "Escape" && team\.open\) \{\s*e\.stopPropagation\(\);\s*team\.set\(false\);\s*coreBtn\.current\?\.focus\(\)/);
  });

  it("the team: the Coordinator plus the five agents, each with its explanation and destination — no double counting", async () => {
    await runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
    const snap = await loadSnapshot(store);
    const room = buildControlRoom(snap, hr(snap), [], NOW);
    expect(room.team.map((c) => c.key)).toEqual(["core", "risk", "journey", "nudge", "insight", "triage"]);
    expect(new Set(room.team.map((c) => c.key))).toEqual(new Set(TEAM_ORDER));
    expect(room.team.map((c) => c.label)).toEqual(["Coordinator", "Risk", "Journey", "Follow-up", "Analyst", "Helpdesk"]);
    const coord = room.team[0];
    expect(coord).toMatchObject({ hero: room.waiting.total, urgent: room.waiting.urgent, waiting: 0, unit: "waiting for a person", breakdown: `${room.waiting.urgent} urgent · ${room.waiting.canWait} can wait` });
    expect(coord.detail).toBe(room.core.detail);
    // Strip content per card: what it does, the last run (looked at / found / added), AI or rules, the Open button.
    for (const c of room.team) {
      expect(c.detail.does.length).toBeGreaterThan(10);
      expect(c.detail.cta).toMatch(/^Open /);
      expect(c.detail.href).toBeTruthy();
      expect(c.detail.mode).toBeTruthy();
    }
    for (const c of room.team.slice(1)) expect(c).toBe(room.agents.find((a) => a.key === c.key));
    for (const part of ["d.lookedAt", "d.found", "d.added", "d.mode", "d.aiCalls", "{d.cta}"]) expect(ui).toContain(part);
    expect(ui).toContain('"Hover an agent to see what it did"');
  });

  it("only one card is highlighted at a time: it lifts, every other card dims", () => {
    for (const k of TEAM_ORDER) {
      const looks = TEAM_ORDER.map((x) => cardLook(k, x));
      expect(looks.filter((l) => l === "lifted")).toHaveLength(1);
      expect(looks.filter((l) => l === "dimmed")).toHaveLength(5);
    }
    expect(TEAM_ORDER.map((x) => cardLook(null, x))).toEqual(new Array(6).fill("normal"));
    const g = createPopoverGroup({ set: () => 0, clear: () => {} });
    for (const k of TEAM_ORDER) {
      g.focus(k);
      expect(g.open).toBe(k);
    }
  });

  it("every card has a line from the core's edge to its own port; 3 left, 3 right, evenly spaced; nothing overlaps", () => {
    for (const w of WIDTHS) {
      const L = teamLayout(w);
      const left = TEAM_ORDER.filter((k) => L.cards[k].c.x < w / 2);
      const right = TEAM_ORDER.filter((k) => L.cards[k].c.x > w / 2);
      expect([left.length, right.length]).toEqual([3, 3]);
      const ys = left.map((k) => L.cards[k].c.y);
      expect(ys[1] - ys[0]).toBe(ys[2] - ys[1]);
      expect(right.map((k) => L.cards[k].c.y)).toEqual(ys);
      expect(L.cards.risk.x).toBeCloseTo(w - (L.cards.insight.x + L.cards.insight.w)); // mirrored margins
      expect(L.core.scale).toBeLessThanOrEqual(OPEN_SCALE);
      expect(L.core.scale).toBeGreaterThanOrEqual(0.5);
      const R = (CORE_PX / 2) * 0.94 * L.core.scale; // the open core's visible radius
      for (const k of TEAM_ORDER) {
        const b = L.cards[k];
        const ln = L.lines[k];
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w).toBeLessThanOrEqual(w);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.y + b.h).toBeLessThanOrEqual(STAGE_H);
        expect(ln.to).toEqual(b.port); // ends at this card's port…
        expect([b.x, b.x + b.w]).toContain(b.port.x); // …which is on the card's edge, facing the core
        expect(Math.abs(b.port.x - w / 2)).toBeLessThan(Math.abs(b.c.x - w / 2));
        expect(Math.hypot(ln.from.x - L.core.open.x, ln.from.y - L.core.open.y)).toBeCloseTo(L.core.edge); // starts at the core's edge
        expect(ln.len).toBeGreaterThan(20);
        // No card under the core.
        const nx = Math.max(b.x, Math.min(L.core.open.x, b.x + b.w));
        const ny = Math.max(b.y, Math.min(L.core.open.y, b.y + b.h));
        expect(Math.hypot(nx - L.core.open.x, ny - L.core.open.y)).toBeGreaterThan(R + 12);
        for (const o of TEAM_ORDER.filter((x) => x !== k)) {
          const c = L.cards[o];
          expect(b.x < c.x + c.w && c.x < b.x + b.w && b.y < c.y + c.h && c.y < b.y + b.h).toBe(false);
        }
      }
    }
  });

  it("one timeline: ripple, staggered droplets on curves, cards grow, numbers count up from 00, core settles smaller (~1.2–1.4 s)", () => {
    expect(OPEN_MS).toBeGreaterThanOrEqual(1150);
    expect(OPEN_MS).toBeLessThanOrEqual(1450);
    const L = teamLayout(1193);
    TEAM_ORDER.forEach((_, i) => {
      expect(cardPhase(0, i)).toEqual({ drop: 0, card: 0, count: 0 });
      expect(cardPhase(OPEN_MS, i)).toEqual({ drop: 1, card: 1, count: 1 });
    });
    // Staggered ~60 ms: at any moment a later droplet is never ahead of an earlier one.
    for (let t = 0; t <= OPEN_MS; t += 20) for (let i = 1; i < 6; i++) expect(cardPhase(t, i).drop).toBeLessThanOrEqual(cardPhase(t, i - 1).drop);
    expect(cardPhase(300, 0).drop).toBeGreaterThan(0);
    expect(cardPhase(300, 5).drop).toBe(0);
    expect(corePhase(150, L).sx).toBeGreaterThan(1); // squash
    expect(corePhase(0, L)).toMatchObject({ scale: 1, sx: 1, sy: 1, at: L.core.closed });
    expect(corePhase(OPEN_MS, L)).toMatchObject({ scale: OPEN_SCALE, sx: 1, sy: 1, at: L.core.open }); // roomy stage: the full open size
    const from = { x: 0, y: 0 };
    const to = { x: 100, y: 50 };
    expect(dropletAt(0, from, to)).toEqual(from);
    expect(dropletAt(1, from, to)).toEqual(to);
    expect(dropletAt(0.5, from, to).y).toBeLessThan(25); // curved, not straight
    for (let t = 0; t <= 1; t += 0.1) expect(countUp(9, t)).toBeLessThanOrEqual(9);
    expect(countUp(9, 0)).toBe(0);
    expect(countUp(9, 1)).toBe(9);
    expect(ui).toContain("import { animate } from \"motion\""); // one animation library
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.dependencies.motion).toBeTruthy();
    expect(pkg.dependencies.gsap).toBeUndefined();
    expect(pkg.dependencies["framer-motion"]).toBeUndefined();
  });

  it("reduced motion: no droplets, no count-up, no ripple — the team fades in place; no WebGL → the static core", () => {
    expect(ui).toMatch(/if \(reduced\) \{[^}]*pRef\.current = to;\s*setP\(to\);\s*return;/);
    expect(ui).toMatch(/\{!reduced &&\s*TEAM_ORDER\.map/); // droplets
    expect(ui).toContain("count={reduced ? 1 : ph.count}");
    expect(ui).toContain('reduced ? "cr-team-fade" : ""');
    expect(css).toMatch(/\.cr-team-fade\[data-shown\] \{/);
    expect(readFileSync("src/components/controlRoom/ControlCore.tsx", "utf8")).toMatch(/reduced \|\| failed( \|\| !idle)? \? <CoreStatic/);
  });

  it("red only for urgent: the core's ring, a card's status light, and the 'N urgent waiting' text — lines and numbers stay ink", () => {
    expect(ui).toContain('style={{ stroke: "var(--cr-wire-line)" }}');
    expect(ui).not.toMatch(/heroRed|a\.alert \? "var\(--cr-red\)"/);
    const reds = ui.slice(ui.indexOf("// ------------------------------------------------------------------ the core panel"), ui.indexOf("// ------------------------------------------------------------------ panels")).match(/--cr-red/g) ?? [];
    expect(reds).toHaveLength(4); // header status dot, error line, the closed readout, the phone header
    expect(css).toMatch(/\[data-theme="dark"\] \.cr-panel \{[^}]*--cr-wire-line: #a9a59b/);
  });

  it("no layout shift: the panel is the same height open and closed (desktop and phone); the team is inert when closed", () => {
    expect(BODY_H).toBe(STAGE_H + 150);
    expect(ui).toContain("style={{ height: STAGE_H }}");
    expect(ui).toContain("style={{ height: STRIP_H }}");
    expect(ui).toContain("style={{ minHeight: NARROW_H }}");
    expect(ui).toContain("inert={!open}");
  });

  it("the core ripples when the team leaves and when it comes back, and is calmer while the team is out", () => {
    const blob = readFileSync("src/components/controlRoom/CoreBlob.tsx", "utf8");
    expect(blob).toMatch(/const spike = since >= 0 && since < 350/);
    expect(blob).toMatch(/calmRef\.current \? 0\.75 : 1/);
    expect(ui).toContain("ripple={ripple} calm={open}");
  });
});

describe("AI calls today: live app traffic vs setup scripts", () => {
  const row = (feature: string, at: string, extra: Partial<AiCallRow> = {}) => ({ id: Math.random().toString(36), at, feature, model: "m", prompt_version: "p", latency_ms: 500, tokens_in: 1, tokens_out: 1, cache_hit: false, outcome: "ok", reject_reason: null, fallback_reason: null, run_id: null, actor_role: "system", input_preview: null, output_preview: null, ...extra }) as unknown as AiCallRow;
  const day = "2026-12-29";
  const rows = [
    row("assistant", `${day}T09:00:00Z`),
    row("helpdesk", `${day}T09:10:00Z`),
    row("summary", `${day}T09:20:00Z`, { cache_hit: true }),
    row("scenario_gen", `${day}T08:00:00Z`),
    row("scenario_gen", `${day}T08:01:00Z`, { outcome: "validated_reject", reject_reason: "shape" }),
    row("scenario_gen", `${day}T08:02:00Z`, { outcome: "fallback", fallback_reason: "rate limited (429)" }),
  ];
  it("scenario:warm calls are counted apart: never in live calls, rejects, fallbacks, latency or the hourly bars", () => {
    const s = summariseCalls(rows, day);
    expect(s).toMatchObject({ calls: 2, setupCalls: 3, cacheHits: 1, rejects: 0, fallbacks: 0 });
    expect(s.p50).toBe(500);
    expect(hourlySpark(rows, Date.parse(`${day}T09:30:00Z`)).reduce((a, b) => a + b, 0)).toBe(2);
    expect(SETUP_FEATURES).toEqual(["scenario_gen"]);
  });
  it("the HR card says it in plain words ('AI ready · last check 2 h ago · 7 urgent waiting'); call counts stay in the Control Room", async () => {
    const { aiCoreLine } = await import("@/components/AiCoreCard");
    expect(aiCoreLine({ ai: true, running: false, lastCheck: "2 h ago", urgent: 7 }).join(" · ")).toBe("AI ready · last check 2 h ago · 7 urgent waiting");
    expect(aiCoreLine({ ai: false, running: false, lastCheck: "5 min ago", urgent: 0 }).join(" · ")).toBe("AI off — standard wording is used · last check 5 min ago · nothing urgent");
    expect(aiCoreLine({ ai: true, running: true, lastCheck: "1 h ago", urgent: 3 }).join(" · ")).toBe("AI ready · checking now");
    expect(aiCoreLine({ ai: true, running: false, lastCheck: null, urgent: 0 })[1]).toMatch(/no check yet/);
    expect(readFileSync("src/components/AiCoreCard.tsx", "utf8")).not.toMatch(/live AI calls|ai-audit/);
    const room = readFileSync("src/components/controlRoom/ControlRoom.tsx", "utf8");
    expect(room).toContain("Live AI calls today");
    expect(room).toMatch(/· setup <b/);
    expect(room).toMatch(/setup \(not app traffic\)/);
  });
});
