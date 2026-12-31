"use client";
import { MeetingsSection } from "./Meetings";
import { MANAGER_DEFAULT_SECTION, MANAGER_NAV } from "@/lib/managerNav";
import { useManagerSection } from "./HrNav";
import { OneSection } from "./SectionSidebar";
import { plainOfflineReason } from "@/lib/offlineReason";
import { alignment } from "@/lib/expectations";
import { AlignmentChip, ExpectationPanel, SuccessMeasuresForm } from "./Checkins";
import { AlertTriangle, Check, Circle, Flag, Sparkles, ListChecks, MessageSquarePlus, MessageSquareText, TrendingUp, UserCheck, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { whoNeedsAttention, type Attention } from "@/lib/attention";
import { insightFacts, insightFingerprint, insightLabel, rulesInsight, type AttentionInsightsResult } from "@/lib/attentionInsight";
import { useData } from "@/lib/client/data";
import { useIdentity } from "@/lib/client/identity";
import { addDays, diffDays, formatDate } from "@/lib/dates";
import { HEALTH } from "@/lib/health";
import { isOverdue, overdueTrend } from "@/lib/rules";
import type { Employee, Snapshot, Task, TaskStatus } from "@/lib/types";
import { joinersOf, type JoinerSummary } from "@/lib/views";
import { AgentBoard, ApprovalQueue } from "./Agents";
import { AppShell } from "./AppShell";
import { ExitDesk } from "./ExitFlow";
import { ArrivalHelpChip, arrivalHelpFor } from "./Arrival";
import { headcount, headcountText, LEAVERS_NOTE } from "@/lib/exits";
import { BuddyView } from "./BuddyView";
import { SinceLastVisit } from "./PageNav";
import { PulseTrend } from "./Pulse";
import { PrepareReviewButton, ReviewsDue } from "./ReviewPack";
import { OneOnOnePrompts, VerifyQueue } from "./Verification";
import { OverdueTrend } from "./charts";
import { ActivityPanel, FeedbackForm, FeedbackList } from "./shared";
import { GroupedPending, shortDue } from "./TaskList";
import { RecommendationLine, useRecommendations } from "./Recommended";
import { FirstNinetyDaysButton } from "./FirstNinetyDays";
import { ManagerAiSaved } from "./AiWorkCard";
import { MorningBrief, SkipLevelSection } from "./Briefs";
import { JoinerLearningLine } from "./PastCohort";
import { PrejoinPackButton } from "./PrejoinPack";
import type { Recommendation } from "@/lib/recommend";
import { InfoButton, Tip, TipBody } from "./Tip";
import { Avatar, Bar, Chevron, Collapse, Empty, HealthBadge, mainReason, Metric, MetricStrip, Modal, PageHeader, Section, Skeleton, Tag } from "./ui";

export function ManagerDashboard() {
  const { snap } = useData();
  const me = useIdentity(snap, "manager");
  return <AppShell me={me}>{snap && me && (me.role === "buddy" ? <BuddyView snap={snap} me={me} /> : <ManagerView snap={snap} me={me} />)}</AppShell>;
}

function ManagerView({ snap, me }: { snap: Snapshot; me: Employee }) {
  // Exit flow: people leaving or not joining are listed under "Leaving or not joining", not in the numbers below.
  const team = joinersOf(snap, (j) => j.manager_id === me.id);
  const mine = team.filter((s) => !s.exit);
  const recs = useRecommendations(snap, me.id);
  const heads = headcount(team.map((s) => s.joiner.id), snap.exits ?? [], snap.today);
  const [feedbackFor, setFeedbackFor] = useState<Employee | null>(null);
  const section = useManagerSection(me);
  const ids = mine.map((m) => m.joiner.id);
  const attention = whoNeedsAttention(mine);
  const insights = useAttentionInsights(me, attention, mine);
  const overdue = mine.flatMap((s) => s.overdue);
  const avg = mine.length ? Math.round(mine.reduce((n, s) => n + s.progress, 0) / mine.length) : 0;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow={`Hiring manager · ${me.department}`} title={`${me.name.split(" ")[0]}'s joiners`} highlight="joiners" subtitle={team.length !== mine.length ? `${headcountText(heads)} — ${LEAVERS_NOTE.charAt(0).toLowerCase()}${LEAVERS_NOTE.slice(1)}` : "Who needs you this week, what you owe them, and what's late."} />
      <SinceLastVisit snap={snap} me={me} joinerIds={ids} />
      {/* One section at a time, picked in the sidebar (src/lib/managerNav.ts). The headline numbers go with the
          default section, Overview › What your AI team found. */}
      <OneSection cfg={MANAGER_NAV} section={section}>
      <div className="space-y-8" data-with={MANAGER_DEFAULT_SECTION}>
      <ReviewsDue snap={snap} viewer={me} joiners={mine.map((s) => s.joiner)} />

      <MetricStrip>
        <Metric label="Joiners" value={mine.length} unit={mine.length === 1 ? "person" : "people"} sub="onboarding with you" />
        <Metric label="Avg progress" value={avg} unit="%" sub="across your joiners" info="progress" />
        <Metric label="Overdue" value={overdue.length} unit={overdue.length === 1 ? "task" : "tasks"} sub={`${overdue.filter((t) => t.owner_id === me.id).length} owned by you`} info="overdue" tone={overdue.length ? "bad" : undefined} />
        <Metric label="Need attention" value={attention.length} unit={attention.length === 1 ? "person" : "people"} sub="based on health signals" info="health" />
      </MetricStrip>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <ManagerAiSaved snap={snap} me={me} />
        </div>
        <MorningBrief me={me} />
      </div>
      </div>
      <SkipLevelSection snap={snap} me={me} />

      {/* The AI card, then the queue full width below it (no empty column next to a long queue). */}
      <div className="space-y-6 lg:space-y-8">
        <AgentBoard snap={snap} me={me} />
        <ApprovalQueue snap={snap} me={me} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:gap-8">
        <Section title="Who needs attention" subtitle="Who needs you this week, and what to do" icon={AlertTriangle} info="attention" className="lg:col-span-2">
          {attention.length === 0 ? (
            <Empty title="Everyone is on track">No joiner has a warning signal worth acting on right now.</Empty>
          ) : (
            <ul className="space-y-4">
              {attention.map((a) => (
                <li key={a.joiner.id} className="panel p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Avatar person={a.joiner} size={32} />
                    <span className="text-[19px] leading-[26px] font-semibold">{a.joiner.name}</span>
                    <span className="ml-auto">
                      <HealthBadge health={a.health} name={a.joiner.name} />
                    </span>
                  </div>
                  <InsightLine insight={insights.get(a.joiner.id)} />
                  <p className="meta mt-2">Why: {a.reason}.</p>
                  <ul className="mt-2 space-y-1.5">
                    {a.actions.map((x) => (
                      <li key={x} className="flex gap-2">
                        <span className="font-bold text-accent-text" aria-hidden>→</span>
                        {x}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Overdue trend" subtitle="Is late work piling up or clearing?" icon={TrendingUp} info="overdue_trend">
          <OverdueTrend data={overdueTrend(mine.flatMap((s) => s.tasks), snap.today)} height={180} />
        </Section>
      </div>

      <Section title="My joiners" subtitle="Each person's progress, health and next milestone at a glance" icon={Users} info="health">
        {mine.length === 0 ? (
          <Empty title="No joiners right now">When someone joins your team, their onboarding appears here automatically.</Empty>
        ) : (
          <div className={`grid grid-cols-1 gap-6 md:grid-cols-2 ${mine.length >= 3 ? "xl:grid-cols-3" : ""}`}>
            {mine.map((s) => (
              <JoinerCard key={s.joiner.id} s={s} snap={snap} me={me} recs={recs?.byJoiner[s.joiner.id] ?? (recs ? [] : undefined)} onFeedback={() => setFeedbackFor(s.joiner)} />
            ))}
          </div>
        )}
      </Section>

      <MeetingsSection snap={snap} me={me} mode="team" />

      <ExitDesk snap={snap} me={me} />

      <Section title="My responsibilities" subtitle="Four things only you can do for each joiner" icon={UserCheck} info="responsibilities">
        {mine.length === 0 && <Empty title="Nothing to do yet">Your four responsibilities per joiner show up here when someone joins your team.</Empty>}
        <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2 lg:grid-cols-3">
          {mine.map((s) => (
            <Responsibilities key={s.joiner.id} s={s} snap={snap} me={me} onFeedback={() => setFeedbackFor(s.joiner)} />
          ))}
        </div>
      </Section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:gap-8">
        <Section title="Pending & overdue" subtitle="Open work due this week or already late — top 3 per joiner" icon={ListChecks} info="pending" className="lg:col-span-2">
          <GroupedPending snap={snap} me={me} groups={mine.map((s) => ({ joiner: s.joiner, health: s.health, tasks: s.tasks.filter((t) => t.status !== "completed" && diffDays(snap.today, t.due_date) <= 7) }))} />
        </Section>
        <div className="space-y-6 lg:space-y-8">
          <VerifyQueue snap={snap} me={me} />
          <Section title="Recent feedback" subtitle="Notes and surveys about your joiners" icon={MessageSquareText} info="recent_feedback">
            <FeedbackList snap={snap} ids={ids} limit={2} />
          </Section>
        </div>
      </div>

      <ActivityPanel snap={snap} me={me} />
      </OneSection>

      {feedbackFor && (
        <Modal title={`Feedback for ${feedbackFor.name}`} onClose={() => setFeedbackFor(null)}>
          <FeedbackForm me={me} joiner={feedbackFor} kind="manager_note" title="Manager note" hint="Shows up live on the joiner's and HR's dashboards, and feeds the health score." onDone={() => setTimeout(() => setFeedbackFor(null), 600)} />
        </Modal>
      )}
    </div>
  );
}

type InsightState = { text: string; source: "llm" | "rules"; reason: string | null } | null;

/** One batched request per change of the attention facts; the server answers from cache until the signals change. */
function useAttentionInsights(me: Employee, attention: Attention[], mine: JoinerSummary[]): Map<string, InsightState> {
  const { post } = useData();
  const facts = attention.map((a) => insightFacts(a, mine.find((s) => s.joiner.id === a.joiner.id)!));
  const fp = facts.map(insightFingerprint).join(",");
  const [res, setRes] = useState<{ fp: string; r: AttentionInsightsResult } | null>(null);
  useEffect(() => {
    if (!facts.length) return;
    let live = true;
    const offline = (reason: string): AttentionInsightsResult => ({ insights: facts.map((f) => ({ joinerId: f.id, text: rulesInsight(f), source: "rules", cached: false })), reason });
    post<AttentionInsightsResult>("/api/attention-insights", { actorId: me.id })
      .then((r) => live && setRes({ fp, r }))
      .catch(() => live && setRes({ fp, r: offline("Couldn't reach the server") }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fp, me.id]);
  const out = new Map<string, InsightState>();
  const r = res?.fp === fp ? res.r : null;
  for (const f of facts) {
    const i = r?.insights.find((x) => x.joinerId === f.id);
    out.set(f.id, i ? { text: i.text, source: i.source, reason: i.source === "rules" ? r!.reason : null } : null);
  }
  return out;
}

function InsightLine({ insight }: { insight: InsightState | undefined }) {
  if (!insight) return <Skeleton rows={1} className="mt-3 h-5" />;
  const ai = insight.source === "llm";
  return (
    <div className="mt-3 flex flex-col items-start gap-1.5 rounded-[10px] border-[1.5px] border-line bg-raised px-3 py-2 sm:flex-row sm:gap-2">
      <span
        className={`chip shrink-0 ${ai ? "" : "bg-warn-soft"}`}
        title={ai ? "Worded by AI from the signals below — check before use. Who and what come from the rules." : `Standard wording${insight.reason ? ` — ${plainOfflineReason(insight.reason)}` : ""}.`}
      >
        {ai && <Sparkles className="h-3.5 w-3.5" aria-hidden />}
        {insightLabel(insight.source)}
      </span>
      <p className="min-w-0 flex-1 text-fg-2">{insight.text}</p>
    </div>
  );
}

function JoinerCard({ s, snap, me, recs, onFeedback }: { s: JoinerSummary; snap: Snapshot; me: Employee; recs: Recommendation[] | undefined; onFeedback: () => void }) {
  const today = snap.today;
  const m = s.nextMilestone;
  const behind = s.progress < s.expected - 15;
  const [expOpen, setExpOpen] = useState(false);
  return (
    <div className="panel flex flex-col gap-4 border-2 border-edge p-5">
      {expOpen && (
        <Modal title={`Expectations — ${s.joiner.name}`} onClose={() => setExpOpen(false)}>
          <ExpectationPanel snap={snap} viewer={me} joiner={s.joiner} />
          <div className="mt-6 border-t-[1.5px] border-line pt-5">
            <SuccessMeasuresForm snap={snap} me={me} joiner={s.joiner} />
          </div>
        </Modal>
      )}
      <div className="flex items-center gap-3">
        <Avatar person={s.joiner} size={44} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[19px] leading-[26px] font-semibold">{s.joiner.name}</div>
          <div className="meta truncate">Day {s.day} · {s.joiner.designation}</div>
        </div>
      </div>
      {arrivalHelpFor(snap, s.joiner.id) && (
        <div>
          <ArrivalHelpChip />
        </div>
      )}
      <div>
        <div className="flex items-center justify-between">
          <span className="label">Health</span>
          <HealthBadge health={s.health} name={s.joiner.name} />
        </div>
        <p className="meta mt-1 line-clamp-2">{mainReason(s.health) ?? "No warning signals — every check passes."}</p>
      </div>
      <Tip content={<TipBody title={`Progress ${s.progress}%`} lines={[`Expected by today: ${s.expected}%`, `${s.tasks.filter((t) => t.status === "completed").length} of ${s.tasks.length} tasks done`, `${s.overdue.length} overdue (${s.overdueMandatory.length} mandatory)`]} />}>
        <button type="button" className="block w-full rounded-[8px] text-left">
          <span className="mb-1.5 flex items-baseline justify-between">
            <span className="label">Progress</span>
            <span className="num">
              {s.progress}% <span className="meta">/ {s.expected}% expected</span>
            </span>
          </span>
          <Bar pct={s.progress} label={`${s.joiner.name} progress`} />
        </button>
      </Tip>
      <div className="flex items-center justify-between gap-2">
        <span className="label">Weekly pulse</span>
        <PulseTrend snap={snap} joiner={s.joiner} />
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="label">Expectations</span>
        <span className="flex items-center gap-2">
          <AlignmentChip a={alignment(snap.feedback, s.joiner.id)} />
          <button type="button" className="btn btn-sm" onClick={() => setExpOpen(true)}>
            View
          </button>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {s.overdue.length > 0 ? <Tag tone="bad">{s.overdue.length} overdue</Tag> : <Tag tone="ok">Nothing overdue</Tag>}
        {behind && <Tag tone="warn">Behind plan</Tag>}
      </div>
      {m && (
        <p className="meta flex items-center gap-1.5">
          <Flag className="h-4 w-4 text-accent-text" aria-hidden />
          Next: {m.title.split(",")[0].replace(" with People Partner", "")} ·{" "}
          {diffDays(today, m.due_date) >= 0 ? `in ${diffDays(today, m.due_date)} days` : <b className="font-semibold text-bad">{-diffDays(today, m.due_date)} days late</b>}
        </p>
      )}
      <RecommendationLine items={recs} />
      <JoinerLearningLine snap={snap} me={me} joiner={s.joiner} />
      <div className="mt-auto space-y-2">
        <PrepareReviewButton snap={snap} viewer={me} joiner={s.joiner} className="w-full" />
        <FirstNinetyDaysButton snap={snap} viewer={me} joiner={s.joiner} className="w-full" />
        <PrejoinPackButton snap={snap} viewer={me} joiner={s.joiner} className="w-full" />
        <button type="button" className="btn w-full" onClick={onFeedback}>
          <MessageSquarePlus className="h-4 w-4" aria-hidden /> Add feedback
        </button>
      </div>
    </div>
  );
}

const NEXT: Record<TaskStatus, { to: TaskStatus; label: string }> = {
  not_started: { to: "in_progress", label: "Start" },
  in_progress: { to: "completed", label: "Mark done" },
  awaiting_verification: { to: "completed", label: "Confirm" },
  completed: { to: "in_progress", label: "Reopen" },
  not_needed: { to: "not_needed", label: "Not needed" },
};

type RespRow = { key: string; label: string; state: "done" | "late" | "open" | "none"; when: string; action?: { label: string; aria: string; run: () => void; busy?: boolean } };

/**
 * One card per joiner: a one-line summary first ("Rohan · all 4 done ✓", "Sneha · 3 late"), collapsed when
 * everything is done and open when something needs action. Rows are single lines: status icon · name · short date ·
 * one small text action. Same data and actions as before (task status step, manager note).
 */
function Responsibilities({ s, snap, me, onFeedback }: { s: JoinerSummary; snap: Snapshot; me: Employee; onFeedback: () => void }) {
  const { post } = useData();
  const [busy, setBusy] = useState<string | null>(null);
  const find = (key: string) => s.tasks.find((t) => t.id.endsWith(`__${key}`));
  const first = s.joiner.name.split(" ")[0];
  const step = async (task: Task) => {
    setBusy(task.id);
    try {
      await post("/api/tasks", { actorId: me.id, taskId: task.id, status: NEXT[task.status].to, expectedStatus: task.status });
    } catch {
      /* shown as a toast (conflict) or by the next refresh */
    } finally {
      setBusy(null);
    }
  };
  const taskRow = (key: string, label: string): RespRow => {
    const task = find(key);
    if (!task) return { key, label, state: "none", when: "Not part of this plan" };
    const state = task.status === "completed" ? "done" : isOverdue(task, snap.today) ? "late" : "open";
    const next = NEXT[task.status];
    return {
      key,
      label,
      state,
      when: shortDue(task, snap.today),
      action: task.status === "not_needed" ? undefined : { label: next.label, aria: `${next.label}: ${label}, ${s.joiner.name}`, run: () => void step(task), busy: busy === task.id },
    };
  };
  const note = s.feedback.find((f) => f.kind === "manager_note");
  const feedbackDue = s.joiner.joining_date ? formatDate(addDays(s.joiner.joining_date, HEALTH.MANAGER_FEEDBACK_DUE_DAY)) : "";
  const feedbackLate = !note && s.day >= HEALTH.MANAGER_FEEDBACK_DUE_DAY;
  const lateBy = s.day - HEALTH.MANAGER_FEEDBACK_DUE_DAY;
  const rows: RespRow[] = [
    taskRow("kra", "Goal setting (KRA)"),
    taskRow("mgr_buddy_calls", "Buddy coordination"),
    taskRow("role_shadowing", "Role shadowing"),
    {
      key: "feedback",
      label: "Feedback",
      state: note ? "done" : feedbackLate ? "late" : "open",
      when: note ? `Given ${formatDate(note.created_at.slice(0, 10))}` : feedbackLate ? (lateBy === 0 ? `Due today (Day ${HEALTH.MANAGER_FEEDBACK_DUE_DAY})` : `${lateBy} day${lateBy === 1 ? "" : "s"} late`) : `Due ${feedbackDue}`,
      action: { label: "Add note", aria: `Add note: feedback for ${s.joiner.name}`, run: onFeedback },
    },
  ];
  const counted = rows.filter((r) => r.state !== "none");
  const late = counted.filter((r) => r.state === "late").length;
  const open = counted.filter((r) => r.state === "open").length;
  const allDone = counted.length > 0 && counted.every((r) => r.state === "done");
  const summary = allDone ? `all ${counted.length} done ✓` : late ? `${late} late` : `${open} to do`;
  const [expanded, setExpanded] = useState(!allDone);
  const panelId = `resp-${s.joiner.id}`;

  return (
    <div className="panel border-2 border-edge p-3">
      <div className="flex items-center gap-2">
        <button type="button" aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded((o) => !o)} className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-[8px] text-left">
          <Avatar person={s.joiner} size={28} />
          <span className="min-w-0 truncate text-[17px] leading-[24px]">
            <b className="font-semibold">{first}</b>
            <span className={allDone ? "text-fg-2" : late ? "font-semibold text-bad" : "text-fg-2"}> · {summary}</span>
          </span>
          <span className="ml-auto">
            <Chevron open={expanded} />
          </span>
        </button>
        <InfoButton k="responsibilities" />
      </div>
      <div id={panelId}>
        <Collapse open={expanded}>
          <ul className="mt-1 divide-y-[1.5px] divide-line">
            {rows.map((r) => (
              <li key={r.key} className="flex min-h-10 items-center gap-2.5 py-1.5">
                <RespIcon state={r.state} />
                <span className="min-w-0 flex-1 text-[15px] leading-[20px] font-medium">{r.label}</span>
                <span className={`shrink-0 text-[13px] ${r.state === "late" ? "font-semibold text-bad" : "text-fg-2"}`}>{r.when}</span>
                {r.action && (
                  <button type="button" className="min-h-8 shrink-0 rounded-[6px] px-1.5 text-[14px] font-semibold text-accent-text underline-offset-2 hover:underline disabled:opacity-60" aria-label={r.action.aria} disabled={r.action.busy} onClick={r.action.run}>
                    {r.action.busy ? "…" : r.action.label}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <OneOnOnePrompts me={me} joiner={s.joiner} tasks={s.tasks} />
        </Collapse>
      </div>
    </div>
  );
}

function RespIcon({ state }: { state: RespRow["state"] }) {
  if (state === "done")
    return (
      <span className="inline-flex w-4 shrink-0 text-ok" title="Done">
        <Check className="h-4 w-4" strokeWidth={3} aria-hidden />
        <span className="sr-only">Done:</span>
      </span>
    );
  if (state === "late")
    return (
      <span className="inline-flex w-4 shrink-0 justify-center text-bad" title="Late">
        <span className="h-2.5 w-2.5 rounded-full bg-current" aria-hidden />
        <span className="sr-only">Late:</span>
      </span>
    );
  return (
    <span className="inline-flex w-4 shrink-0 text-fg-2" title={state === "none" ? "Not in this plan" : "Open"}>
      <Circle className="h-4 w-4" strokeWidth={2.2} aria-hidden />
      <span className="sr-only">{state === "none" ? "Not in this plan:" : "Open:"}</span>
    </span>
  );
}
