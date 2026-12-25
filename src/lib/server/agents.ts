// Coordinator (server part): one run = plan (pure) → board messages → LLM wording → proposals → log.
// Guards: only proposals are written (never tasks/feedback); one open proposal per key (re-runs refresh it);
// ≤ 20 agent_messages per run; one LLM call for all drafts + at most one for insights, none if nothing changed;
// every run is logged to events. Runs are serialised so two triggers can't race on the same proposals.
import "server-only";
import { AGENT_RULES } from "@/lib/agentRules";
import { capLines, planRun } from "@/lib/agents/coordinator";
import { draftAll } from "@/lib/agents/drafts";
import { feedbackFingerprint, insightItems, llmReport, rulesReport } from "@/lib/agents/insight";
import { recurringQuestions, type AnonQuestion } from "@/lib/anon";
import { TRIGGER_LABEL, type BandInfo, type InsightReport, type Line, type Planned, type Trigger } from "@/lib/agents/types";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import type { AgentMessage, Nudge } from "@/lib/types";
import { logEvent } from "./actions";
import { takeBoardQueue } from "./anon";
import { getLlm } from "./llm";
import { getStore, loadSnapshot, type Store } from "./store";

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
  messages: number;
  limited: boolean;
  duration_ms: number;
  llm: { drafts: "llm" | "template" | "none-needed"; insight: "llm" | "rules" | "unchanged" | "skipped" };
}

let chain: Promise<unknown> = Promise.resolve();

export function runAgents(opts: RunOptions, store: Store = getStore(), llm: LlmProvider = getLlm("agents")): Promise<RunSummary> {
  const run = chain.then(() => doRun(opts, store, llm));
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
  const scopeIds = new Set(snap.employees.filter((e) => e.role === "joiner" && (!opts.joinerIds || opts.joinerIds.includes(e.id))).map((e) => e.id));
  const future = (await store.all<Nudge>("nudges")).filter((n) => n.status === "proposed" && n.created_on && n.created_on > snap.today && scopeIds.has(n.employee_id));
  await Promise.all(future.map((n) => store.update("nudges", n.id, { status: "dismissed", dismiss_reason: "Clock moved back before this proposal", decided_by: "agent:coordinator", decided_at: new Date().toISOString(), updated_at: new Date().toISOString() })));

  const plan = planRun(snap, { joinerIds: opts.joinerIds, previousBands });
  const scopeLabel = full ? `${plan.joiners.length} joiners` : plan.joiners.map((j) => j.name.split(" ")[0]).join(", ");

  // ---- messages, written one by one so the board fills live
  let seq = 0;
  let written = 0;
  const say = async (from: string, to: string, content: Omit<Content, "seq">) => {
    written++;
    await store.insert("agent_messages", [{ id: `am_${crypto.randomUUID().slice(0, 12)}`, run_id, from_agent: from, to_agent: to, content: { ...content, seq: seq++, on: snap.today }, created_at: new Date().toISOString() }]);
  };
  const line = (l: Line, extra: Record<string, unknown> = {}) => say(l.from, l.to, { type: "line", text: l.text, joiner_ids: l.joiner_ids, audience: l.audience, ...extra });

  await say("coordinator", "all", {
    type: "run_start",
    trigger: opts.trigger,
    detail: opts.detail ?? null,
    actor: opts.actorId,
    text: `Run started — ${TRIGGER_LABEL[opts.trigger]}${opts.detail ? ` (${opts.detail})` : ""}. Checking ${scopeLabel}: Risk → Journey → Nudge${full ? " → Insight" : ""}.`,
    joiner_ids: full ? undefined : opts.joinerIds,
  });

  // Reserve one slot for the Insight line in full runs; the cap keeps start + lines + end ≤ MAX.
  const body: Line[] = [...(opts.notes ?? []), { from: "coordinator", to: "risk", text: "Recompute health with the rules and report band changes." }, ...plan.lines.risk];
  if (plan.lines.journey.length) body.push({ from: "coordinator", to: "journey", text: "Some joiners hit the adaptive-journey triggers — propose plan changes." }, ...plan.lines.journey);
  body.push({ from: "coordinator", to: "nudge", text: "Check overdue work, missing feedback, milestones and pre-joining readiness." }, ...plan.lines.nudge);
  const { kept, limited } = capLines(body, AGENT_RULES.MAX_MESSAGES, full ? 1 : 0);
  for (const l of kept) await line(l, l.text.startsWith("Message limit reached") ? { limit: true } : {});

  // ---- Triage agent: anonymous-question decisions since the last run. Batched into runs on purpose: a board line
  // per question at the moment it was asked would carry a timestamp. Plain labels only, never the question text.
  const triage = await takeBoardQueue(store, snap.today);
  if (triage.length) {
    const counts = new Map<string, number>();
    for (const t of triage) counts.set(t, (counts.get(t) ?? 0) + 1);
    const shown = [...counts].slice(0, AGENT_RULES.TRIAGE_LINES);
    for (const [text, n] of shown) await line({ from: "triage", to: "coordinator", text: n > 1 ? `${text} (×${n})` : text, audience: "hr" });
    const rest = [...counts].slice(AGENT_RULES.TRIAGE_LINES).reduce((s, [, n]) => s + n, 0);
    if (rest) await line({ from: "triage", to: "coordinator", text: `…and ${rest} more triage decision${rest === 1 ? "" : "s"} (HR › Anonymous questions).`, audience: "hr" });
  }

  // ---- proposals (idempotent upsert), written with template drafts first so the queue fills at once
  const openById = new Map(snap.nudges.map((n) => [n.id, n]));
  const now = new Date().toISOString();
  let created = 0;
  let updated = 0;
  const ids = new Map<string, string>(); // proposal key → nudge id
  // Independent rows → written in parallel (the unique index still blocks duplicates).
  await Promise.all(
    plan.planned.map(async (p) => {
      if (p.state === "new") {
        const row = toRow(p, p.template, "template", run_id, now, snap.today);
        try {
          await store.insert("nudges", [row]);
          ids.set(p.key, row.id as string);
          created++;
        } catch (e) {
          if (!/duplicate|unique/i.test((e as Error).message)) throw e; // a concurrent run beat us to it
        }
      } else if (p.state === "changed") {
        const keepEdited = openById.get(p.existing_id!)?.draft_source === "edited";
        await store.update("nudges", p.existing_id!, {
          summary: p.summary,
          recipient_role: p.recipient_role,
          recipient_id: p.recipient_id,
          signals: { items: p.signals, trigger: p.trigger },
          proposed_changes: p.proposed_changes,
          run_id,
          updated_at: now,
          ...(keepEdited ? {} : { draft_text: p.template, draft_source: "template" }),
        });
        if (!keepEdited) ids.set(p.key, p.existing_id!);
        updated++;
      }
    }),
  );
  await Promise.all(
    plan.stale.map((n) => store.update("nudges", n.id, { status: "dismissed", dismiss_reason: "No longer applies — closed by the Coordinator", decided_by: "agent:coordinator", decided_at: now, run_id, updated_at: now })),
  );

  // ---- wording: ONE LLM call for the new/changed drafts (never overwrites a human edit or a decided proposal)
  const needDraft = plan.planned.filter((p) => ids.has(p.key));
  const drafts = await draftAll(needDraft, llm);
  if (drafts.llm === "llm") {
    const current = new Map((await store.all<Nudge>("nudges")).map((n) => [n.id, n]));
    await Promise.all(
      [...drafts.texts].map(([key, d]) => {
        const id = ids.get(key);
        const n = id ? current.get(id) : undefined;
        if (d.source !== "llm" || !n || n.status !== "proposed" || n.draft_source !== "template") return null;
        return store.update("nudges", n.id, { draft_text: d.text, draft_source: "llm" });
      }),
    );
  }
  const llmDrafts = [...drafts.texts.values()].filter((d) => d.source === "llm").length;

  // ---- Insight agent (full runs only; at most one LLM call, none if feedback didn't change)
  let insight: RunSummary["llm"]["insight"] = "skipped";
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
        report = await llmReport(base, llm);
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
    await say("insight", "coordinator", { type: "insight_report", text: text + qText, audience: "hr", fingerprint: fp, report });
  }

  // ---- end of run
  const open = snap.nudges.filter((n) => n.status === "proposed").length + created - plan.stale.length;
  const duration_ms = Date.now() - t0;
  const llmUsed = { drafts: drafts.llm, insight };
  const bands = { ...(previousBands ?? {}), ...plan.bands };
  await say("coordinator", "queue", {
    type: "run_end",
    text: `Done in ${(duration_ms / 1000).toFixed(1)} s: ${created} new, ${updated} updated, ${plan.stale.length} closed${needDraft.length ? ` (${llmDrafts ? `${llmDrafts} worded by the LLM` : "template drafts — AI offline"})` : ""}. Nothing is sent until a person approves it.`,
    trigger: opts.trigger,
    detail: opts.detail ?? null,
    duration_ms,
    created,
    updated,
    closed: plan.stale.length,
    open,
    limited,
    bands,
    llm: llmUsed,
    llm_error: drafts.error ?? null,
    llm_drafts: llmDrafts,
    joiner_ids: full ? undefined : opts.joinerIds,
  });

  await logEvent(store, {
    actor: opts.actorId,
    action: "agents.run",
    entity: "agent_run",
    entity_id: run_id,
    on_date: snap.today,
    after: { trigger: opts.trigger, detail: opts.detail ?? null, duration_ms, created, updated, closed: plan.stale.length, messages: written, limited, llm: llmUsed, joiners: plan.joiners.length },
    source: opts.source,
  });

  return { run_id, created, updated, closed: plan.stale.length, messages: written, limited, duration_ms, llm: llmUsed };
}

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
