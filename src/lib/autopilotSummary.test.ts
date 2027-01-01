// Autopilot run summary (src/lib/agents/plain.ts › autopilotRunSummary, shown at the top of the approval queue and as
// one toast per run): real counts from the latest finished run, scoped to the viewer; nothing at all with Autopilot
// OFF; "See auto-approved" / "See what needs you" filter the queue (?auto=approved | needs). In-memory store, AI offline.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { autopilotRunSummary, autoQuery, approvalsQuery, parseAutoFilter, queueGroups } from "@/lib/agents/plain";
import { decidedFor, queueFor } from "@/lib/agents/view";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { isAutoApproved } from "@/lib/autopilot";
import { runAgents } from "@/lib/server/agents";
import { setAutopilot } from "@/lib/server/autopilot";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";
import type { Employee, Snapshot } from "@/lib/types";

const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "LLM_PROVIDER=none", chat: () => Promise.reject(new Error("offline")) };
let store: Store;
const run = () => runAgents({ trigger: "manual", actorId: "emp_meera" }, store, OFFLINE);
const person = (s: Snapshot, id: string) => s.employees.find((e) => e.id === id) as Employee;
const SRC = join(process.cwd(), "src");

beforeEach(() => {
  store = memoryStore(freshMemory());
});

describe("Autopilot run summary: counts", () => {
  it("Autopilot OFF: no summary, whatever has run (nothing changes on the page)", async () => {
    await run();
    const s = await loadSnapshot(store);
    for (const id of ["emp_meera", "emp_ananya"]) expect(autopilotRunSummary(s, person(s, id)), id).toBeNull();
  });

  it("switched ON but no run since: no summary (the last run was before Autopilot)", async () => {
    await run();
    await setAutopilot({ actorId: "emp_meera", on: true }, store);
    const s = await loadSnapshot(store);
    expect(autopilotRunSummary(s, person(s, "emp_meera"))).toBeNull();
  });

  it("ON, then a run: the real number it approved and the real number left for a person, per viewer", async () => {
    await setAutopilot({ actorId: "emp_meera", on: true }, store);
    const r = await run();
    const s = await loadSnapshot(store);
    const hr = autopilotRunSummary(s, person(s, "emp_meera"))!;
    expect(hr).not.toBeNull();
    const hrMe = person(s, "emp_meera");
    expect(hr.approved.length).toBeGreaterThan(0);
    expect(hr.approved.every(isAutoApproved)).toBe(true);
    expect(hr.approved.map((n) => n.id).sort()).toEqual(decidedFor(s, hrMe).filter(isAutoApproved).map((n) => n.id).sort());
    expect(hr.approved.length).toBeLessThanOrEqual(r.auto_approved); // the run's count also holds welcome emails
    expect(hr.needs).toBe(queueFor(s, hrMe).length);
    expect(hr.needs).toBeGreaterThan(0);
    expect(hr.text).toBe(`Autopilot approved ${hr.approved.length} low-risk step${hr.approved.length === 1 ? "" : "s"} · ${hr.needs} need${hr.needs === 1 ? "s" : ""} a person`);
    // A manager sees only their own joiners' part of it.
    const mgr = autopilotRunSummary(s, person(s, "emp_ananya"))!;
    expect(mgr.approved.length).toBeLessThanOrEqual(hr.approved.length);
    expect(mgr.needs).toBe(queueFor(s, person(s, "emp_ananya")).length);
    const mine = new Set(s.employees.filter((e) => e.manager_id === "emp_ananya").map((e) => e.id));
    expect(mgr.approved.every((n) => mine.has(n.employee_id))).toBe(true);
  });

  it("a second run with nothing new: 0 approved this time, same people-count", async () => {
    await setAutopilot({ actorId: "emp_meera", on: true }, store);
    await run();
    const before = autopilotRunSummary(await loadSnapshot(store), person(await loadSnapshot(store), "emp_meera"))!;
    await new Promise((r) => setTimeout(r, 5));
    await run();
    const s = await loadSnapshot(store);
    const after = autopilotRunSummary(s, person(s, "emp_meera"))!;
    expect(after.runId).not.toBe(before.runId);
    expect(after.approved).toHaveLength(0);
    expect(after.needs).toBe(before.needs);
    expect(after.text).toBe(`Autopilot approved 0 low-risk steps · ${after.needs} need${after.needs === 1 ? "s" : ""} a person`);
  });

  it("singular wording", async () => {
    await setAutopilot({ actorId: "emp_meera", on: true }, store);
    await run();
    const s = await loadSnapshot(store);
    const sum = autopilotRunSummary(s, person(s, "emp_meera"))!;
    const one = { ...s, nudges: s.nudges.filter((n) => !isAutoApproved(n) || n.id === sum.approved[0].id).filter((n) => n.status !== "proposed" || n.id === queueFor(s, person(s, "emp_meera"))[0].id) };
    expect(autopilotRunSummary(one, person(one, "emp_meera"))!.text).toBe("Autopilot approved 1 low-risk step · 1 needs a person");
  });
});

describe("Autopilot run summary: filters", () => {
  it("?auto= parses only the two values", () => {
    expect(parseAutoFilter("approved")).toBe("approved");
    expect(parseAutoFilter("needs")).toBe("needs");
    for (const v of [null, undefined, "", "all", "APPROVED"]) expect(parseAutoFilter(v)).toBeNull();
  });

  it("the links open the approval queue section and replace the other filters (keeping ?as=)", () => {
    const p = new URLSearchParams("as=emp_ananya&section=agents&type=messages&joiner=emp_sneha");
    expect(autoQuery(p, "approved")).toBe("?as=emp_ananya&section=approvals&auto=approved");
    expect(autoQuery(p, "needs")).toBe("?as=emp_ananya&section=approvals&auto=needs");
    // …and the joiner filter clears ?auto= the same way.
    expect(approvalsQuery(new URLSearchParams("as=emp_ananya&auto=needs"), ["emp_sneha"])).toBe("?as=emp_ananya&section=approvals&joiner=emp_sneha");
  });

  it("\"See what needs you\" is the whole open queue; \"See auto-approved\" lists exactly the summary's approvals", async () => {
    await setAutopilot({ actorId: "emp_meera", on: true }, store);
    await run();
    const s = await loadSnapshot(store);
    const me = person(s, "emp_meera");
    const sum = autopilotRunSummary(s, me)!;
    expect(queueGroups(s, me).total).toBe(sum.needs);
    const ui = readFileSync(join(SRC, "components", "Agents.tsx"), "utf8");
    expect(ui).toContain('auto === "approved" && summary ?');
    expect(ui).toMatch(/summary\.approved\.map\(\(n\) => \(\s*<DecidedRow/);
    expect(ui).toContain('data-auto-link="approved"');
    expect(ui).toContain('data-auto-link="needs"');
    expect(ui).toContain("See auto-approved");
    expect(ui).toContain("See what needs you");
  });

  it("the toast never counts before Autopilot has finished: it waits for this tab's run, then for two refreshes", () => {
    // Autopilot approves AFTER the run is written; a refresh in between showed "approved 0" while the queue said 3.
    const toast = readFileSync(join(SRC, "components", "AutopilotRunToast.tsx"), "utf8");
    expect(toast).toContain("const running = useLocalRunInFlight();");
    expect(toast).toContain("!!snap && !running");
    const settle = Number(toast.match(/const AUTOPILOT_SETTLE_MS = (\d+);/)?.[1]);
    const poll = Number(readFileSync(join(SRC, "lib", "client", "data.tsx"), "utf8").match(/setInterval\(refresh, (\d+)\)/)?.[1]);
    expect(poll).toBeGreaterThan(0);
    expect(settle).toBeGreaterThan(2 * poll);
  });

  it("the line is announced politely and the toast respects reduced motion; per-approval toasts give way to it", () => {
    const ui = readFileSync(join(SRC, "components", "Agents.tsx"), "utf8");
    expect(ui).toMatch(/role="status" aria-live="polite" data-autopilot-summary/);
    const css = readFileSync(join(SRC, "app", "globals.css"), "utf8");
    expect(css).toMatch(/prefers-reduced-motion[\s\S]{0,200}\.toast \{ animation: none/);
    const shell = readFileSync(join(SRC, "components", "AppShell.tsx"), "utf8");
    expect(shell).toContain("<AutopilotRunToast snap={snap} me={me} />");
    expect(shell).toMatch(/role="status"\s+aria-live="polite"/);
    const data = readFileSync(join(SRC, "lib", "client", "data.tsx"), "utf8");
    expect(data).toContain('action === "nudge.auto_approved"');
    expect(data).toContain("!autopilotSummarised(e.action)");
  });
});
