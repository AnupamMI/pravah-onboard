// AI Control Room: every number comes from agent runs, approvals or ai_calls; empty data → empty state, not placeholders.
import { existsSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { AGENT_RULES } from "@/lib/agentRules";
import { HEALTH_FILTERS, matchesFilter, parseHealthFilter, parseQueueFilter, QUEUE_FILTERS, queueGroups } from "@/lib/agents/plain";
import type { AiCallRow } from "@/lib/aiAudit";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { buildControlRoom, GUARDRAILS, hourlySpark, NODE_FILTER, nodeHref } from "@/lib/controlRoom";
import { CLOSE_DELAY, createPopoverGroup, OPEN_DELAY } from "@/lib/client/popoverGroup";
import { overlap, placePopover } from "@/lib/popoverPlace";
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
    expect(by.risk).toMatchObject({ status: "ran", value: "1 joiner needs help", alert: true });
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
    expect(nodeHref("risk", me)).toBe("/hr?as=emp_meera&health=needs-help#risks-and-onboarding-health");
    expect(nodeHref("journey", me)).toBe("/hr?as=emp_meera&type=plan-change#approvals");
    expect(nodeHref("nudge", me)).toBe("/hr?as=emp_meera&type=messages#approvals");
    expect(nodeHref("insight", me)).toBe("/hr?as=emp_meera#ai-summary-and-interventions");
    expect(nodeHref("triage", me)).toBe("/hr?as=emp_meera#anonymous-questions");
    // The anchors are real section ids (slug of the Section title) in the components.
    const src = ["HrDashboard", "AnonQuestions", "Agents", "controlRoom/ControlRoom"].map((f) => readFileSync(`src/components/${f}.tsx`, "utf8")).join("\n");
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

  it("nodes are links with a popover described for screen readers; Esc closes; a first tap on a phone only opens it", () => {
    const ui = readFileSync("src/components/controlRoom/ControlRoom.tsx", "utf8");
    expect(ui).toContain("aria-describedby={popId}");
    expect(ui).toContain("ctx.group.focus(id)");
    expect(ui).toMatch(/e\.key === "Escape"/);
    expect(ui).toMatch(/pointer\.current === "touch" && !wasOpen\.current/);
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

describe("Popovers never cover another card, the core or its label (popoverPlace)", () => {
  // The wide stage at its narrowest (1024 px viewport): cards 236 x 150, core 280 in the middle, label under it.
  const W = 972;
  const card = (cx: number, cy: number) => ({ x: cx - 118, y: cy - 75, w: 236, h: 150 });
  const cards = { risk: card(W * 0.15, 100), journey: card(W * 0.15, 620), nudge: card(W * 0.85, 100), insight: card(W * 0.85, 620), triage: card(W * 0.5, 620) };
  const blob = { x: W / 2 - 140, y: 150, w: 280, h: 280 };
  const label = { x: W / 2 - 90, y: 434, w: 180, h: 40 };
  const size = { w: 300, h: 330 };
  const bounds = { x: 8, w: W - 16 };
  for (const key of Object.keys(cards) as (keyof typeof cards)[]) {
    it(`${key}: the chosen spot covers nothing it must not, and stays inside the panel's width`, () => {
      const others = Object.entries(cards).filter(([k]) => k !== key).map(([, r]) => r);
      const { rect } = placePopover(key, cards[key], size, [...others, blob, label], bounds);
      for (const r of [...others, blob, label]) expect(overlap(rect, r)).toBe(0);
      expect(rect.x).toBeGreaterThanOrEqual(bounds.x);
      expect(rect.x + rect.w).toBeLessThanOrEqual(bounds.x + bounds.w);
    });
  }
  it("side nodes open toward the centre when there is room, and flip when there isn't", () => {
    const wide = { x: 0, y: 0, w: 2000, h: 720 };
    const far = { x: 900, y: 150, w: 280, h: 280 };
    expect(placePopover("risk", { x: 100, y: 25, w: 236, h: 150 }, size, [far], { x: 0, w: wide.w }).spot).toBe("right-top");
    expect(placePopover("risk", cards.risk, size, [blob, label, cards.journey], bounds).spot).not.toMatch(/^right/);
    expect(placePopover("triage", cards.triage, size, [label, blob, cards.journey, cards.insight], bounds).spot).toBe("below-center"); // upward would cover the label
  });
  it("the core's popover avoids every card", () => {
    const { rect } = placePopover("core", label, size, Object.values(cards), bounds);
    for (const r of Object.values(cards)) expect(overlap(rect, r)).toBe(0);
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
    expect(by.risk.unit).toBe("joiner needs help");
    for (const a of room.agents) expect(a.alert).toBe(a.urgent > 0);
    expect(by.triage).toMatchObject({ hero: 0, unit: "sorted by AI today", breakdown: "Runs when a question is asked", value: "Runs when someone asks a question", alert: false });
  });
});

describe("AI Control Room visual polish", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const ui = readFileSync("src/components/controlRoom/ControlRoom.tsx", "utf8");
  const blob = readFileSync("src/components/controlRoom/CoreBlob.tsx", "utf8");
  const svg = readFileSync("src/components/controlRoom/ControlCore.tsx", "utf8");
  it("light core: no dense surface, a few teal lines, a soft teal inner core, a sparse halo; dark keeps its look + the inner core", () => {
    const light = css.slice(css.indexOf(".cr-panel {"), css.indexOf('[data-theme="dark"] .cr-panel'));
    const dark = css.slice(css.indexOf('[data-theme="dark"] .cr-panel'));
    expect(light).toMatch(/--cr-core-mesh-opacity: 0;/);
    expect(light).toMatch(/--cr-core-wire: var\(--accent\)/);
    expect(Number(light.match(/--cr-core-wire-detail: (\d+)/)![1])).toBeLessThan(Number(dark.match(/--cr-core-wire-detail: (\d+)/)![1]));
    expect(light).toMatch(/--cr-core-glow: var\(--accent\)/);
    expect(light).toMatch(/--cr-core-halo-kind: sparse/);
    expect(dark).toMatch(/--cr-core-mesh-opacity: 1;/);
    expect(dark).toMatch(/--cr-core-glow-opacity: 0\.\d+/);
    for (const v of ["--cr-core-wire", "--cr-core-glow", "--cr-core-halo", "--cr-core-wire-detail", "--cr-core-mesh-opacity"]) expect(blob).toContain(`"${v}"`);
    for (const v of ["--cr-core-wire", "--cr-core-glow", "--cr-core-halo"]) expect(svg).toContain(`var(${v})`); // the reduced-motion drawing matches
  });
  it("the Helpdesk line starts under the core's label; ports on every line; travelling dots only while a run is real, never with reduced motion", () => {
    expect(ui).toMatch(/geo\.label\.y \+ geo\.label\.h \+ 8/);
    expect(ui).toMatch(/<circle cx=\{x1\} cy=\{y1\} r=\{4\}/);
    expect(ui).toMatch(/<circle cx=\{x2\} cy=\{y2\} r=\{4\}/);
    expect(ui).toMatch(/!reduced &&\s*phases\[a\.key\]/);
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
    expect(shell.match(/xl:grid xl:grid-cols-\[11\.5rem_minmax\(0,1fr\)\] xl:gap-6/g)?.length).toBe(2);
    expect(shell).toContain("<SectionNavPlaceholder />");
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
