// Coordinator (server part): one run = plan (pure) → board messages → LLM wording → proposals → log.
// Guards: only proposals are written (never tasks/feedback); one open proposal per key (re-runs refresh it);
// ≤ 20 agent_messages per run; one LLM call for all drafts + at most one for insights, none if nothing changed;
// every run is logged to events. Runs are serialised so two triggers can't race on the same proposals.
// The run's RESULTS are one atomic write (store.writeAgentRun → Postgres agent_write_run): proposal closes, refreshes
// and inserts, the Insight + run-end board messages and the agents.run event — all or nothing. If a person decided a
// proposal (or another instance opened one) after the run read the data, nothing is written and the run re-plans
// from fresh data (same idempotency keys, so a re-plan never duplicates). Narrative lines still stream live.
import "server-only";
import { AGENT_RULES } from "@/lib/agentRules";
import { capLines, planRun } from "@/lib/agents/coordinator";
import { draftAll } from "@/lib/agents/drafts";
import { feedbackFingerprint, insightItems, llmReport, rulesReport } from "@/lib/agents/insight";
import { recurringQuestions, type AnonQuestion } from "@/lib/anon";
import { TRIGGER_LABEL, type BandInfo, type InsightReport, type Line, type Planned, type Trigger } from "@/lib/agents/types";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import type { AgentMessage, Nudge, Snapshot } from "@/lib/types";
import { eventRow } from "./actions";
import { takeBoardQueue } from "./anon";
import { takeCircleQueue } from "./circle";
import { exitSurveys } from "./exits";
import type { ArrivalCheckin, RelocationAnswer } from "@/lib/arrival";
import { learningLine } from "@/lib/agents/exit";
import { autopilotOn, runAutopilot } from "./autopilot";
import { fillPacks } from "./prejoinPack";
import { recordChoices, strategyStats, sweepIgnored } from "./learning";
import { strategyLog, strategyLogText } from "@/lib/learning";
import { formatDate } from "@/lib/dates";
import { getLlm } from "./llm";
import { getStore, loadSnapshot, StoreConflict, type Store } from "./store";
import { recordAgentRun, recordAiCall, withAudit } from "./audit";

export interface RunOptions {
  trigger: Trigger;
  actorId: string;
  /** Limit to these joiners (manager runs, survey, plan change). */
  joinerIds?: string[];
  /** Shown in the run header, e.g. "Day 31 for Sneha". */
  detail?: string;
  /** Lines to post right after the run starts (e.g. the Journey agent's template choice for a new joiner). */
  notes?: Line[];
  source?: string;
}

export interface RunSummary {
  run_id: string;
  created: number;
  updated: number;
  closed: number;
  /** Low-risk proposals Autopilot approved after this run (0 while it's off). */
  auto_approved: number;
  messages: number;
  limited: boolean;
  duration_ms: number;
  llm: { drafts: "llm" | "template" | "none-needed"; insight: "llm" | "rules" | "unchanged" | "skipped" };
}

let chain: Promise<unknown> = Promise.resolve();

export function runAgents(opts: RunOptions, store: Store = getStore(), llm: LlmProvider = getLlm("agents")): Promise<RunSummary> {
  const t0 = Date.now();
  const run = chain.then(() => doRun(opts, store, llm)).catch((e) => {
    recordAiCall({ feature: "agent_run", outcome: "error", fallbackReason: String((e as Error).message).slice(0, 120), latencyMs: Date.now() - t0 }, store);
    throw e;
  });
  chain = run.catch(() => undefined);
  return run;
}

type Content = { type: string; text?: string; seq: number; joiner_ids?: string[]; audience?: string } & Record<string, unknown>;

async function doRun(opts: RunOptions, store: Store, llm: LlmProvider): Promise<RunSummary> {
  const t0 = Date.now();
  const snap = await loadSnapshot(store);
  const run_id = `run_${t0.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const full = !opts.joinerIds;

  const msgs = snap.agent_messages as AgentMessage[];
  const lastEnd = msgs.find((m) => (m.content as Content).type === "run_end");
  const previousBands = (lastEnd?.content.bands as Record<string, BandInfo> | undefined) ?? null;
  const lastInsight = msgs.find((m) => (m.content as Content).type === "insight_report");

  // Time travel: open proposals made after the (moved-back) simulated date haven't happened yet. Close them so
  // they can't block a fresh proposal with the same key; they stay hidden while the clock is earlier.
  // (Written with the rest of the results, below.)
  const scopeIds = new Set(snap.employees.filter((e) => e.role === "joiner" && (!opts.joinerIds || opts.joinerIds.includes(e.id))).map((e) => e.id));
  const futureCloses = async (today: string) =>
    (await store.all<Nudge>("nudges"))
      .filter((n) => n.status === "proposed" && n.created_on && n.created_on > today && scopeIds.has(n.employee_id))
      .map((n) => ({ id: n.id, patch: { status: "dismissed", dismiss_reason: "Clock moved back before this proposal", decided_by: "agent:coordinator", decided_at: new Date().toISOString(), updated_at: new Date().toISOString() } }));

  // Anonymous exit surveys never reach the snapshot; full runs hand them to the Analyst (no person id in them).
  const surveys = full ? await exitSurveys(store, snap.today) : [];
  const arrival = { relocations: await store.all<RelocationAnswer>("relocations"), checkins: await store.all<ArrivalCheckin>("arrival_checkins") };
  // Outcome learning: proposals left past 3 working days count as ignored (−1), then the stats the agents choose by.
  await sweepIgnored(store, snap.today);
  const strategies = await strategyStats(store);
  let plan = planRun(snap, { joinerIds: opts.joinerIds, previousBands, exitSurveys: surveys, arrival, strategies });
  const scopeLabel = full ? `${plan.joiners.length} joiners` : plan.joiners.map((j) => j.name.split(" ")[0]).join(", ");

  // ---- messages, written one by one so the board fills live
  let seq = 0;
  let written = 0;
  const message = (from: string, to: string, content: Omit<Content, "seq">) => {
    written++;
    return { id: `am_${crypto.randomUUID().slice(0, 12)}`, run_id, from_agent: from, to_agent: to, content: { ...content, seq: seq++, on: snap.today }, created_at: new Date().toISOString() };
  };
  const say = async (from: string, to: string, content: Omit<Content, "seq">) => {
    await store.insert("agent_messages", [message(from, to, content)]);
  };
  const line = (l: Line, extra: Record<string, unknown> = {}) => say(l.from, l.to, { type: "line", text: l.text, joiner_ids: l.joiner_ids, audience: l.audience, ...extra });

  await say("coordinator", "all", {
    type: "run_start",
    trigger: opts.trigger,
    detail: opts.detail ?? null,
    actor: opts.actorId,
    text: `Run started — ${TRIGGER_LABEL[opts.trigger]}${opts.detail ? ` (${opts.detail})` : ""}. Checking ${scopeLabel}: Risk → Journey → Follow-up${full ? " → Analyst" : ""}.`,
    joiner_ids: full ? undefined : opts.joinerIds,
  });

  // Reserve one slot for the Insight line in full runs, and one for the probability log when new proposals choose a
  // strategy; the cap keeps start + lines + end ≤ MAX.
  const logs = plan.planned.some((p) => p.state === "new" && p.strategy?.length) ? 1 : 0;
  const body: Line[] = [...(opts.notes ?? []), { from: "coordinator", to: "risk", text: "Recompute health with the rules and report band changes." }, ...plan.lines.risk];
  if (plan.lines.journey.length) body.push({ from: "coordinator", to: "journey", text: "Some joiners hit the adaptive-journey triggers — propose plan changes." }, ...plan.lines.journey);
  body.push({ from: "coordinator", to: "nudge", text: "Check overdue work, missing feedback, milestones and pre-joining readiness." }, ...plan.lines.nudge);
  const { kept, limited } = capLines(body, AGENT_RULES.MAX_MESSAGES, (full ? 1 : 0) + logs);
  for (const l of kept) await line(l, l.text.startsWith("Message limit reached") ? { limit: true } : {});

  // ---- Triage agent: anonymous-question decisions since the last run. Batched into runs on purpose: a board line
  // per question at the moment it was asked would carry a timestamp. Plain labels only, never the question text.
  // Joiner Circle screening lines join the same Helpdesk queue (role only — never a name or an id).
  const triage = [...(await takeBoardQueue(store, snap.today)), ...(await takeCircleQueue(store, snap.today))];
  if (triage.length) {
    const counts = new Map<string, number>();
    for (const t of triage) counts.set(t, (counts.get(t) ?? 0) + 1);
    const shown = [...counts].slice(0, AGENT_RULES.TRIAGE_LINES);
    for (const [text, n] of shown) await line({ from: "triage", to: "coordinator", text: n > 1 ? `${text} (×${n})` : text, audience: "hr" });
    const rest = [...counts].slice(AGENT_RULES.TRIAGE_LINES).reduce((s, [, n]) => s + n, 0);
    if (rest) await line({ from: "triage", to: "coordinator", text: `…and ${rest} more helpdesk decision${rest === 1 ? "" : "s"} (HR › Anonymous questions).`, audience: "hr" });
  }

  // ---- wording: ONE LLM call for the new/changed drafts, before anything is written (never a human edit)
  const editedNow = (snapNow: Snapshot, p: Planned) => p.state === "changed" && snapNow.nudges.find((n) => n.id === p.existing_id)?.draft_source === "edited";
  const needDraft = plan.planned.filter((p) => p.state === "new" || (p.state === "changed" && !editedNow(snap, p)));
  const drafts = await draftAll(needDraft, withAudit(llm, { feature: "agent_draft", runId: run_id }));

  // ---- Insight agent (full runs only; at most one LLM call, none if feedback didn't change)
  let insight: RunSummary["llm"]["insight"] = "skipped";
  let insightMsg: { from: string; to: string; content: Omit<Content, "seq"> } | null = null;
  if (full) {
    const anon = (await store.all<AnonQuestion>("anon_questions")).filter((q) => q.created_at <= snap.today);
    const recurring = recurringQuestions(anon, snap.documents);
    const fp = `${feedbackFingerprint(insightItems(snap))}#q:${recurring.map((g) => `${g.count}${g.gap ? "g" : ""}`).join(",")}`;
    const prev = lastInsight?.content as { fingerprint?: string; report?: InsightReport } | undefined;
    let report: InsightReport;
    if (prev?.fingerprint === fp && prev.report) {
      report = prev.report;
      insight = "unchanged";
    } else {
      const base = rulesReport(snap, plan.joiners, recurring);
      try {
        report = await llmReport(base, withAudit(llm, { feature: "insight", runId: run_id }));
      } catch {
        report = base;
      }
      insight = report.source;
    }
    const top = report.themes.filter((t) => t.id !== "positive").slice(0, 2);
    const text =
      insight === "unchanged"
        ? `No new feedback since the last run — ${report.themes.length} theme${report.themes.length === 1 ? "" : "s"} unchanged.`
        : top.length
          ? `${report.themes.length} theme${report.themes.length === 1 ? "" : "s"} from ${report.feedback_count} feedback items: ${top.map((t) => `“${t.title}” (${t.evidence[0].joiner.split(" ")[0]}, ${t.evidence[0].source}${t.evidence[0].rating ? ` ${t.evidence[0].rating}/5` : ""})`).join("; ")}.`
          : `No recurring problems in ${report.feedback_count} feedback items.`;
    const q = report.questions ?? [];
    const qText = q.length ? ` Recurring anonymous question: “${q[0].sample}” ×${q[0].count}${q[0].gap ? ` — possible document gap (${q[0].gap.doc ?? "no document covers it"})` : ""}.` : "";
    insightMsg = { from: "insight", to: "coordinator", content: { type: "insight_report", text: text + qText + learningLine(surveys, plan.learning), audience: "hr", fingerprint: fp, report, exit_surveys: surveys.length, learning: plan.learning } };
  }

  // ---- results: one atomic write; re-plan from fresh data if a person (or another instance) got there first
  const seqBase = seq;
  const writtenBase = written;
  const llmUsed = { drafts: drafts.llm, insight };
  let result: { created: number; updated: number; closed: number; duration_ms: number; llmDrafts: number } | null = null;
  let current = snap;
  const autopilot = await autopilotOn(store);
  for (let attempt = 1; attempt <= AGENT_RULES.WRITE_ATTEMPTS && !result; attempt++) {
    seq = seqBase;
    written = writtenBase;
    if (attempt > 1) {
      current = await loadSnapshot(store);
      plan = planRun(current, { joinerIds: opts.joinerIds, previousBands, exitSurveys: surveys, arrival, strategies });
    }
    const now = new Date().toISOString();
    const closes = [...(await futureCloses(current.today)), ...plan.stale.map((n) => ({ id: n.id, patch: { status: "dismissed", dismiss_reason: "No longer applies — closed by the Coordinator", decided_by: "agent:coordinator", decided_at: now, run_id, updated_at: now } }))];
    const inserts: Record<string, unknown>[] = [];
    const chosen: { nudge_id: string; joiner_id: string; strategy: NonNullable<Planned["strategy"]> }[] = [];
    const updates: { id: string; patch: Record<string, unknown> }[] = [];
    let llmDrafts = 0;
    const draftFor = (p: Planned) => {
      const d = drafts.texts.get(p.key); // a re-plan reuses the wording; a key it didn't word keeps its template
      if (d?.source === "llm") llmDrafts++;
      return d?.source === "llm" ? { draft_text: d.text, draft_source: "llm" } : { draft_text: p.template, draft_source: "template" };
    };
    for (const p of plan.planned) {
      if (p.state === "new") {
        const d = draftFor(p);
        const row = toRow(p, d.draft_text, d.draft_source as "llm" | "template", run_id, now, current.today);
        inserts.push(row);
        if (p.strategy?.length) chosen.push({ nudge_id: String(row.id), joiner_id: p.employee_id, strategy: p.strategy });
      } else if (p.state === "changed") {
        const keepEdited = editedNow(current, p);
        updates.push({
          id: p.existing_id!,
          patch: { summary: p.summary, recipient_role: p.recipient_role, recipient_id: p.recipient_id, signals: { items: p.signals, trigger: p.trigger }, proposed_changes: p.proposed_changes, run_id, updated_at: now, ...(keepEdited ? {} : draftFor(p)) },
        });
      }
    }
    const created = inserts.length;
    const updated = updates.length;
    const closed = plan.stale.length;
    const open = current.nudges.filter((n) => n.status === "proposed").length + created - closed;
    const duration_ms = Date.now() - t0;
    const bands = { ...(previousBands ?? {}), ...plan.bands };
    // The probability log: every strategy chosen in this run, with the chance it had (HR's trace; stored with each choice too).
    const log = strategyLog(chosen, current.today, now);
    const messages = [
      ...(insightMsg ? [message(insightMsg.from, insightMsg.to, insightMsg.content)] : []),
      ...(log.length ? [message("coordinator", "coordinator", { type: "strategy_log", text: strategyLogText(log, formatDate(log[0].window_end)), entries: log, audience: "hr" })] : []),
      message("coordinator", "queue", {
        type: "run_end",
        text: `Done in ${(duration_ms / 1000).toFixed(1)} s: ${created} new, ${updated} updated, ${closed} closed${needDraft.length ? ` (${llmDrafts ? `${llmDrafts} worded by the LLM` : "template drafts — AI offline"})` : ""}.${autopilot ? " Autopilot is on: it approves low-risk reminders to joiners; everything else waits for a person." : " Nothing is sent until a person approves it."}`,
        trigger: opts.trigger,
        detail: opts.detail ?? null,
        duration_ms,
        created,
        updated,
        closed,
        open,
        limited,
        bands,
        llm: llmUsed,
        llm_error: drafts.error ?? null,
        llm_drafts: llmDrafts,
        joiner_ids: full ? undefined : opts.joinerIds,
      }),
    ];
    const event = eventRow(
      {
        actor: opts.actorId,
        action: "agents.run",
        entity: "agent_run",
        entity_id: run_id,
        after: { trigger: opts.trigger, detail: opts.detail ?? null, duration_ms, created, updated, closed, messages: written, limited, llm: llmUsed, joiners: plan.joiners.length, joiner_ids: full ? null : plan.joiners.map((j) => j.id), ...(attempt > 1 ? { replanned: attempt - 1 } : {}) },
        source: opts.source,
      },
      current.today,
    );
    try {
      await store.writeAgentRun({ closes, updates, inserts, messages, events: [event] });
      result = { created, updated, closed, duration_ms, llmDrafts };
      // Record each strategy chosen and why (reward 0 until the result is known).
      await recordChoices(store, chosen, current.today);
    } catch (e) {
      if (!(e instanceof StoreConflict) || attempt === AGENT_RULES.WRITE_ATTEMPTS) throw e;
    }
  }
  const r = result!;
  // Pre-joining pack: every pre-Day-1 joiner in scope gets the drafts they're missing (never an LLM call on the reset).
  await fillPacks(store, { joinerIds: opts.joinerIds, useLlm: opts.trigger !== "demo_reset", llm }).catch((e) => console.error("pre-joining pack", e));
  // Autopilot (HR's switch): approve the low-risk ones now, through the same approval code as a person's click.
  const auto = autopilot ? await runAutopilot(store, { joinerIds: opts.joinerIds }) : { approved: [], skipped: [] };
  recordAgentRun({ runId: run_id, startedAt: new Date(t0).toISOString(), durationMs: r.duration_ms, summary: `${TRIGGER_LABEL[opts.trigger]}: ${r.created} new, ${r.updated} updated, ${r.closed} closed · drafts: ${DRAFTS_WORDED[llmUsed.drafts]} · Analyst: ${ANALYST_WORDED[llmUsed.insight]}` }, store);
  return { run_id, created: r.created, updated: r.updated, closed: r.closed, auto_approved: auto.approved.length, messages: written, limited, duration_ms: r.duration_ms, llm: llmUsed };
}

const DRAFTS_WORDED: Record<RunSummary["llm"]["drafts"], string> = { llm: "LLM", template: "templates", "none-needed": "none needed" };
const ANALYST_WORDED: Record<RunSummary["llm"]["insight"], string> = { llm: "LLM", rules: "rules", unchanged: "unchanged", skipped: "skipped" };

function toRow(p: Planned, draft: string, source: "llm" | "template", run_id: string, now: string, today: string): Record<string, unknown> {
  const row: Omit<Nudge, "id"> & { id: string } = {
    id: `ng_${crypto.randomUUID().slice(0, 12)}`,
    employee_id: p.employee_id,
    task_id: p.task_id,
    agent: p.agent,
    kind: p.kind,
    recipient_role: p.recipient_role,
    recipient_id: p.recipient_id,
    reason: p.reason,
    summary: p.summary,
    draft_text: draft,
    draft_source: source,
    signals: { items: p.signals, trigger: p.trigger },
    proposed_changes: p.proposed_changes,
    status: "proposed",
    run_id,
    decided_by: null,
    decided_at: null,
    decided_on: null,
    dismiss_reason: null,
    created_on: today,
    created_at: now,
    updated_at: now,
  };
  return row as unknown as Record<string, unknown>;
}
