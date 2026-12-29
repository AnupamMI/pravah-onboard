"use client";
import { CheckpointInsights, ExpectationPanel } from "./Checkins";
import { HrPods } from "./Pods";
import { AlertTriangle, ArrowRight, BarChart3, Clock, Cpu, Grid3x3, ListChecks, MessageSquareText, Sparkles } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { SCALE } from "@/lib/scaleMeta";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { HEALTH_FILTERS, parseHealthFilter } from "@/lib/agents/plain";
import { X } from "lucide-react";
import { latestInsight } from "@/lib/agents/view";
import { whoNeedsAttention } from "@/lib/attention";
import { useData } from "@/lib/client/data";
import { useIdentity } from "@/lib/client/identity";
import { diffDays } from "@/lib/dates";
import { BAND_LABEL, type Band } from "@/lib/health";
import { healthOverview } from "@/lib/overview";
import { overdueTrend } from "@/lib/rules";
import type { Employee, Phase, Snapshot } from "@/lib/types";
import { joinersOf, type JoinerSummary } from "@/lib/views";
import { AgentBoard, AgentChip, ApprovalQueue } from "./Agents";
import { EvidenceOverview, VerifyQueue } from "./Verification";
import { HrAnonQuestions } from "./AnonQuestions";
import { ContentGaps } from "./HrInsights";
import { PulseDetail, PulseSpark } from "./Pulse";
import { PrepareReviewButton, ReviewsDue } from "./ReviewPack";
import { SinceLastVisit } from "./PageNav";
import { AddJoiner } from "./AddJoiner";
import { EarlyExits, ExitDesk } from "./ExitFlow";
import { ExitLetters } from "./Letters";
import { MissingAcks } from "./Policies";
import { PrejoinDocsDesk } from "./Prejoin";
import { CircleModeration } from "./Circle";
import { ArrivalPatterns } from "./Arrival";
import { headcount, headcountText, LEAVERS_NOTE } from "@/lib/exits";
import { AiCoreCard } from "./AiCoreCard";
import { AppShell } from "./AppShell";
import { DeptStackedBars, HealthGauge, OverdueTrend, statusCounts } from "./charts";
import { ActivityPanel, FeedbackList } from "./shared";
import { GroupedPending } from "./TaskList";
import { InfoButton, Tip, TipBody } from "./Tip";
import { JourneyTemplates } from "./Templates";
import { TimeSlider } from "./TimeSlider";
import { Avatar, BAND_COLOR, BandChip, Empty, HealthBadge, mainReason, Metric, MetricStrip, PageHeader, scoreSignals, Section, SegmentedTabs, useRememberedTab, WhyList } from "./ui";

// Demo scale: ~200 synthetic joiners (src/lib/scale.ts), only loaded when HR switches to it — never on first paint.
const ScaleView = dynamic(() => import("./ScaleView"), {
  ssr: false,
  loading: () => <div className="card min-h-[720px]" aria-busy="true" aria-label="Loading the demo scale view" />,
});

export function HrDashboard() {
  const { snap } = useData();
  const me = useIdentity(snap, "hr");
  return <AppShell me={me}>{snap && me && <HrView snap={snap} me={me} />}</AppShell>;
}

const PHASES: { key: Phase; label: string; short: string }[] = [
  { key: "pre", label: "Pre-joining", short: "Pre" },
  { key: "onboarding", label: "Onboarding", short: "Day 1–30" },
  { key: "post", label: "Post-onboarding", short: "Day 30–90" },
];
const BANDS: Band[] = ["on_track", "watch", "needs_support"];

/** "Brief data (5)" ↔ "Demo scale": a URL switch (?data=scale), so a link or a reload keeps the view. */
function DataToggle({ scale, brief }: { scale: boolean; brief: number }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const href = (on: boolean) => {
    const next = new URLSearchParams(params.toString());
    for (const k of ["data", "dept", "person"]) next.delete(k);
    if (on) next.set("data", "scale");
    const q = next.toString();
    return q ? `${pathname}?${q}` : pathname;
  };
  const opt = (on: boolean, label: string) => (
    <Link href={href(on)} scroll={false} aria-current={scale === on ? "true" : undefined} className={`rounded-[8px] px-3 py-2 text-[15px] font-semibold ${scale === on ? "bg-ink text-accent-fg" : "text-fg hover:bg-muted"}`}>
      {label}
    </Link>
  );
  return (
    <nav aria-label="Which data to show" className="-mt-3 flex w-fit flex-wrap gap-1 rounded-[10px] border-2 border-edge bg-surface p-1">
      {opt(false, `Brief data (${brief})`)}
      {opt(true, SCALE.LABEL)}
    </nav>
  );
}

function HrView({ snap, me }: { snap: Snapshot; me: Employee }) {
  const scale = useSearchParams().get("data") === "scale";
  const briefCount = joinersOf(snap).filter((j) => !j.exit).length;
  if (scale)
    return (
      <div className="space-y-8">
        <PageHeader eyebrow="HR · People Partner" title="Onboarding at scale" highlight="at scale" subtitle={`${me.name} · synthetic demo data · agents and the AI Control Room keep using the brief data`} />
        <DataToggle scale brief={briefCount} />
        <ScaleView today={snap.today} />
      </div>
    );
  return <BriefView snap={snap} me={me} toggle={<DataToggle scale={false} brief={briefCount} />} />;
}

function BriefView({ snap, me, toggle }: { snap: Snapshot; me: Employee; toggle: React.ReactNode }) {
  // Exit flow: people leaving or not joining are left out of every average and count below (LEAVERS_NOTE).
  const everyone = joinersOf(snap);
  const all = everyone.filter((j) => !j.exit);
  const heads = headcount(everyone.map((j) => j.joiner.id), snap.exits ?? [], snap.today);
  const anyExit = all.length !== everyone.length;
  const avg = all.length ? Math.round(all.reduce((s, j) => s + j.progress, 0) / all.length) : 0;
  const overdue = all.flatMap((j) => j.overdue);
  const surveys = snap.feedback.filter((f) => f.kind.endsWith("_survey") && f.rating !== null);
  const avgSurvey = surveys.length ? (surveys.reduce((s, f) => s + f.rating!, 0) / surveys.length).toFixed(1) : "—";
  const depts = new Set(all.map((j) => j.joiner.department)).size;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="HR · People Partner" title="Onboarding overview" highlight="overview" subtitle={`${me.name} · all departments · ${anyExit ? headcountText(heads) : `${all.length} joiners in their first 90 days`}`} />
      {toggle}
      {anyExit && <p className="meta -mt-5">{LEAVERS_NOTE}</p>}
      <SinceLastVisit snap={snap} me={me} joinerIds={all.map((j) => j.joiner.id)} />
      <ReviewsDue snap={snap} viewer={me} joiners={all.map((j) => j.joiner)} />

      <MetricStrip>
        <Metric label="Joiners" value={all.length} unit="active" sub={anyExit ? headcountText(heads).replace(/^\d+ active · /, "") : `across ${depts} departments`} />
        <Metric label="Avg progress" value={avg} unit="%" sub="computed from tasks" info="progress" />
        <Metric label="Overdue" value={overdue.length} unit={overdue.length === 1 ? "task" : "tasks"} sub={`${overdue.filter((t) => t.mandatory).length} mandatory`} info="overdue" tone={overdue.length ? "bad" : undefined} />
        <Metric label="Survey score" value={avgSurvey} unit="/ 5" sub={`from ${surveys.length} survey${surveys.length === 1 ? "" : "s"}`} info="survey_score" />
      </MetricStrip>

      <AiCoreCard snap={snap} me={me} />

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2 lg:gap-8">
        <AgentBoard snap={snap} me={me} />
        <ApprovalQueue snap={snap} me={me} />
      </div>

      <Section title="Organisation overview" subtitle="How many joiners are healthy, and whether late work is growing" icon={BarChart3} info="bands">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
          <BandSplit all={all} />
          <OverdueTrend data={overdueTrend(all.flatMap((j) => j.tasks), snap.today)} />
        </div>
      </Section>

      <Section title="Risks & onboarding health" subtitle="Everyone ranked by health, lowest first — pick a person to see why" icon={AlertTriangle} info="health">
        <Risks all={all} snap={snap} me={me} />
      </Section>

      <Section title="Phase-wise completion" subtitle="Each joiner × each phase — deeper teal means more done; hover or tap a cell" icon={Grid3x3} info="phase_matrix">
        <Heatmap all={all} today={snap.today} />
      </Section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:gap-8">
        <Section title="Pending & overdue" subtitle="Open work due this week or late — lowest health first, top 3 each" icon={ListChecks} info="pending" className="lg:col-span-2">
          <GroupedPending
            snap={snap}
            me={me}
            groups={[...all].sort((a, b) => a.health.score - b.health.score).map((s) => ({ joiner: s.joiner, health: s.health, tasks: s.tasks.filter((t) => t.status !== "completed" && diffDays(snap.today, t.due_date) <= 7) }))}
          />
        </Section>
        <Section title="Department trends" subtitle="Where each department's onboarding work stands" icon={BarChart3} info="dept_trends">
          <DeptStackedBars
            rows={[...new Set(all.map((j) => j.joiner.department))].map((d) => {
              const list = all.filter((j) => j.joiner.department === d);
              const ids = everyone.filter((j) => j.joiner.department === d).map((j) => j.joiner.id);
              const h = headcount(ids, snap.exits ?? [], snap.today);
              return { dept: h.active === ids.length ? d : `${d} · ${headcountText(h)}`, counts: statusCounts(list.flatMap((j) => j.tasks), snap.today), avg: Math.round(list.reduce((s, j) => s + j.progress, 0) / list.length) };
            })}
          />
        </Section>
      </div>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2 lg:gap-8">
        <EarlyExits snap={snap} />
        <ExitDesk snap={snap} me={me} />
      </div>
      <ExitLetters snap={snap} me={me} />
      <ArrivalPatterns me={me} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:gap-8">
        <Section title="Feedback & survey insights" subtitle="What joiners, managers and buddies are saying" icon={MessageSquareText} info="feedback_insights">
          <SurveyInsights snap={snap} all={all} />
        </Section>
        <Section
          title="AI summary & interventions"
          subtitle="A short read-out and the top three things HR could do next"
          icon={Sparkles}
          info="ai_summary"
          className="lg:col-span-2"
          action={<SummaryLabel snap={snap} />}
        >
          <Summary all={all} snap={snap} />
        </Section>
      </div>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2 lg:gap-8">
        <HrAnonQuestions snap={snap} me={me} />
      </div>

      <ContentGaps snap={snap} me={me} />

      <div className="grid grid-cols-1 items-start gap-6 lg:gap-8 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <VerifyQueue snap={snap} me={me} />
        <EvidenceOverview snap={snap} joiners={all.map((s) => s.joiner)} />
      </div>

      <MissingAcks snap={snap} me={me} />
      <PrejoinDocsDesk snap={snap} me={me} />
      <CircleModeration snap={snap} me={me} />

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2 lg:gap-8">
        <AddJoiner snap={snap} me={me} />
        <JourneyTemplates snap={snap} />
      </div>

      <HrPods snap={snap} me={me} />

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2 lg:gap-8">
        <Section title="Time slider" subtitle="Demo control — move the date and watch every number recompute" icon={Clock} info="time_slider">
          <TimeSlider snap={snap} me={me} />
        </Section>
        <Section title="AI Control Room" subtitle="The AI core and its agents, what's waiting for a person, AI calls today and every call in the log" icon={Cpu} info="ai_audit">
          <p className="mb-4 text-fg-2">See what each agent last did, whether it used the AI or fell back to the rules, the guardrails, and the full AI audit log.</p>
          <Link href={`/hr/ai?as=${me.id}`} className="btn-primary w-fit">
            Open the AI Control Room <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </Section>
      </div>
      <ActivityPanel snap={snap} limit={4} />
    </div>
  );
}

function BandSplit({ all }: { all: JoinerSummary[] }) {
  return (
    <div>
      <div className="mb-3 flex items-center gap-1">
        <span className="label">Health bands</span>
        <InfoButton k="bands" />
      </div>
      <div className="flex h-5 overflow-hidden rounded-full border-2 border-edge bg-surface-2">
        {BANDS.map((b, i) => {
          const people = all.filter((j) => j.health.band === b);
          if (!people.length) return null;
          return (
            <Tip key={b} content={<TipBody title={`${BAND_LABEL[b]}: ${people.length} ${people.length === 1 ? "person" : "people"}`} lines={people.map((p) => `${p.joiner.name} · ${p.health.score}`)} />}>
              <button
                type="button"
                aria-label={`${BAND_LABEL[b]}: ${people.length}`}
                className={`block h-full ${i > 0 ? "border-l-2 border-edge" : ""}`}
                style={{ width: `${(people.length / all.length) * 100}%`, background: BAND_COLOR[b] }}
              />
            </Tip>
          );
        })}
      </div>
      <div className="mt-4 flex flex-wrap gap-x-8 gap-y-4">
        {BANDS.map((b) => (
          <div key={b}>
            <div className="num text-[40px] leading-none">{all.filter((j) => j.health.band === b).length}</div>
            <div className="mt-1.5">
              <BandChip band={b} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Heatmap({ all, today }: { all: JoinerSummary[]; today: string }) {
  // Teal intensity only — status colours are not used for "how much".
  const cell = (pct: number) => `color-mix(in oklab, var(--accent) ${Math.round(8 + pct * 0.82)}%, var(--muted))`;
  return (
    <div>
      <div className="grid grid-cols-[minmax(0,1.1fr)_repeat(3,minmax(0,1fr))] gap-2 sm:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))_minmax(0,0.9fr)]">
        <div />
        {PHASES.map((p) => (
          <div key={p.key} className="label pb-1 text-center">
            <span className="hidden sm:inline">{p.label}</span>
            <span className="sm:hidden">{p.short}</span>
          </div>
        ))}
        <div className="label hidden pb-1 text-center sm:block">Health</div>
        {all.map((j) => (
          <div key={j.joiner.id} className="contents">
            <div className="flex min-w-0 items-center gap-2 py-1">
              <span className="hidden sm:block">
                <Avatar person={j.joiner} size={30} />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 truncate font-semibold">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full border border-edge sm:hidden" style={{ background: BAND_COLOR[j.health.band] }} title={BAND_LABEL[j.health.band]} />
                  <span className="truncate sm:hidden">{j.joiner.name.split(" ")[0]}</span>
                  <span className="hidden truncate sm:inline">{j.joiner.name}</span>
                </div>
                <div className="meta truncate">
                  Day {j.day}
                  <span className="hidden sm:inline"> · {j.joiner.department}</span>
                </div>
              </div>
            </div>
            {PHASES.map((p) => {
              const ph = j.phases[p.key];
              const late = j.overdue.filter((t) => t.phase === p.key);
              return (
                <Tip
                  key={p.key}
                  content={
                    <TipBody title={`${j.joiner.name} · ${p.label}`} lines={[`${ph.pct}% complete (${ph.done} of ${ph.total} done)`, late.length ? `${late.length} overdue:` : "Nothing overdue"]}>
                      {late.length > 0 && (
                        <ul className="opacity-85">
                          {late.slice(0, 3).map((t) => (
                            <li key={t.id}>• {t.title} ({diffDays(t.due_date, today)}d late)</li>
                          ))}
                        </ul>
                      )}
                    </TipBody>
                  }
                >
                  <button
                    type="button"
                    aria-label={`${j.joiner.name}, ${p.label}: ${ph.pct}%${late.length ? `, ${late.length} overdue` : ""}`}
                    className={`num relative grid min-h-12 place-items-center rounded-[10px] border-2 text-[16px] ${late.length ? "border-bad" : "border-edge"}`}
                    style={{ background: cell(ph.pct), color: ph.pct >= 55 ? "var(--accent-fg)" : "var(--fg)", outline: late.length ? "2px solid var(--bad)" : undefined, outlineOffset: late.length ? "-5px" : undefined }}
                  >
                    {ph.pct}%
                  </button>
                </Tip>
              );
            })}
            <div className="hidden place-items-center sm:grid">
              <BandChip band={j.health.band} />
            </div>
          </div>
        ))}
      </div>
      <div className="meta mt-5 flex flex-wrap items-center gap-4">
        <span className="inline-flex items-center gap-1.5">
          0%
          {[0, 25, 50, 75, 100].map((v) => (
            <span key={v} className="h-3 w-5 rounded-[3px] border border-edge" style={{ background: cell(v) }} aria-hidden />
          ))}
          100%
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[3px] border-2 border-bad" aria-hidden /> Something overdue in that phase
        </span>
      </div>
    </div>
  );
}

const RISK_TABS = ["why", "pulse", "expectations"] as const;
type RiskTab = (typeof RISK_TABS)[number];

/**
 * Risks & onboarding health. Top row (equal height): people list with the main reason and a pulse sparkline,
 * next to the selected person's summary (gauge + top 3 signals). Below, full width: tabs with every signal,
 * the weekly pulse and the expectation check.
 */
function Risks({ all, snap, me }: { all: JoinerSummary[]; snap: Snapshot; me: Employee }) {
  // ?health=needs-help (from the AI Control Room's Risk node) shows only joiners who need help; "Clear" removes it.
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filter = parseHealthFilter(params.get("health"));
  const clearFilter = () => {
    const next = new URLSearchParams(params.toString());
    next.delete("health");
    router.replace(`${pathname}?${next.toString()}#risks-and-onboarding-health`, { scroll: false });
  };
  const ranked = [...all].sort((a, b) => a.health.score - b.health.score);
  const sorted = filter ? ranked.filter((s) => s.health.band === HEALTH_FILTERS[filter].band) : ranked;
  const [sel, setSel] = useState<string | null>(null);
  const [tab, setTab] = useRememberedTab<RiskTab>("pravah.hr.riskTab", RISK_TABS);
  const current = sorted.find((s) => s.joiner.id === sel) ?? sorted[0];
  const chip = filter && (
    <p className="mb-4 flex flex-wrap items-center gap-2 text-[14px]" role="status">
      <span className="chip bg-accent-soft normal-case tracking-normal">
        Showing: {HEALTH_FILTERS[filter].label} ({sorted.length} of {ranked.length})
      </span>
      <button type="button" className="btn btn-sm" onClick={clearFilter}>
        <X className="h-4 w-4" aria-hidden /> Clear
      </button>
    </p>
  );
  if (!current)
    return filter ? (
      <>
        {chip}
        <Empty title="No one needs help right now">Every joiner is on track or only slightly behind.</Empty>
      </>
    ) : (
      <Empty title="No joiners yet">Health appears here as soon as someone starts onboarding.</Empty>
    );
  const first = current.joiner.name.split(" ")[0];
  const seeAll = () => {
    setTab("why");
    const el = document.getElementById("risk-detail-tab-why");
    el?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
    el?.focus({ preventScroll: true });
  };
  return (
    <div className="space-y-6">
      {chip}
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)] lg:gap-8">
        <ul className="flex flex-col gap-2 lg:h-full" aria-label="Joiners by health, lowest first">
          {sorted.map((s) => {
            const active = s.joiner.id === current.joiner.id;
            const reason = mainReason(s.health);
            return (
              <li key={s.joiner.id} className="lg:flex lg:flex-1">
                <button
                  type="button"
                  onClick={() => setSel(s.joiner.id)}
                  aria-pressed={active}
                  className={`flex w-full flex-col justify-center rounded-[10px] border-2 px-3 py-2.5 text-left transition-colors ${active ? "border-edge bg-raised" : "border-transparent hover:bg-raised"}`}
                  style={active ? { boxShadow: "2px 2px 0 var(--shadow-ink)" } : undefined}
                >
                  <span className="flex items-center gap-3">
                    <span className="w-28 shrink-0 truncate font-semibold sm:w-40">{s.joiner.name}</span>
                    <span className="relative h-3 flex-1 overflow-hidden rounded-full border-[1.5px] border-edge bg-surface-2">
                      <span className="absolute inset-y-0 left-0" style={{ width: `${s.health.score}%`, background: BAND_COLOR[s.health.band] }} />
                    </span>
                    <span className="num w-8 shrink-0 text-right">{s.health.score}</span>
                    <span className="hidden w-36 shrink-0 sm:block">
                      <BandChip band={s.health.band} />
                    </span>
                  </span>
                  <span className="mt-1 flex items-center gap-3">
                    <span className="meta min-w-0 flex-1 truncate">{reason ?? "No warning signals"}</span>
                    <PulseSpark snap={snap} joiner={s.joiner} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="panel flex flex-col border-2 border-edge p-5">
          <div className="mb-2 text-center text-[19px] leading-[26px] font-semibold">{current.joiner.name}</div>
          <HealthGauge health={current.health} size={168} />
          <div className="mt-4 border-t-[1.5px] border-line pt-4">
            <WhyList health={current.health} limit={3} onSeeAll={seeAll} header={false} disclaimer={false} />
          </div>
          <div className="mt-auto pt-4 empty:hidden">
            <PrepareReviewButton snap={snap} viewer={me} joiner={current.joiner} className="w-full" />
          </div>
        </div>
      </div>
      <div className="border-t-[1.5px] border-line pt-5">
        <SegmentedTabs
          id="risk-detail"
          label={`Details for ${current.joiner.name}`}
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "why", label: `Why (${scoreSignals(current.health).length})`, content: <WhyList health={current.health} columns /> },
            { id: "pulse", label: "Weekly pulse", content: <PulseDetail snap={snap} joiner={current.joiner} /> },
            { id: "expectations", label: "Expectations", content: <ExpectationPanel snap={snap} viewer={me} joiner={current.joiner} wide /> },
          ]}
        />
        <p className="sr-only" aria-live="polite">Showing details for {first}</p>
      </div>
    </div>
  );
}

function SurveyInsights({ snap, all }: { snap: Snapshot; all: JoinerSummary[] }) {
  const ids = all.map((j) => j.joiner.id);
  const low = snap.feedback.filter((f) => ids.includes(f.employee_id) && f.rating !== null && f.rating <= 2);
  return (
    <div className="space-y-5">
      <CheckpointInsights snap={snap} joiners={all.map((j) => j.joiner)} />
      {low.length > 0 && (
        <div className="rounded-[10px] border-2 border-edge bg-bad-soft p-4">
          <div className="label">
            {low.length} low rating{low.length > 1 ? "s" : ""} (2/5 or below)
          </div>
          {low.map((f) => (
            <p key={f.id} className="mt-1.5">
              <b className="font-semibold">{snap.employees.find((e) => e.id === f.employee_id)?.name}:</b> “{f.text}”
            </p>
          ))}
        </div>
      )}
      <FeedbackList snap={snap} ids={ids} limit={3} />
    </div>
  );
}

function Summary({ all, snap }: { all: JoinerSummary[]; snap: Snapshot }) {
  const attention = whoNeedsAttention(all);
  const overdue = all.flatMap((j) => j.overdue);
  const compliance = overdue.filter((t) => t.tags.includes("compliance") || t.mandatory);
  const byDept = Object.entries(
    overdue.reduce<Record<string, number>>((m, t) => {
      const d = all.find((j) => j.joiner.id === t.employee_id)!.joiner.department;
      m[d] = (m[d] ?? 0) + 1;
      return m;
    }, {}),
  ).sort((a, b) => b[1] - a[1]);
  const ownerCounts = overdue.reduce<Record<string, number>>((m, t) => ((m[t.owner_role] = (m[t.owner_role] ?? 0) + 1), m), {});
  const topOwner = Object.entries(ownerCounts).sort((a, b) => b[1] - a[1])[0];
  const overview = healthOverview(all);

  const report = latestInsight(snap);
  const ai = report?.source === "llm";
  const themes = (report?.themes ?? []).filter((t) => t.id !== "positive").slice(0, 3);

  return (
    <div className="space-y-6">
      {ai && (
        <div className="rounded-[10px] border-2 border-edge p-4" style={{ background: "var(--agent-insight-soft)" }}>
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <AgentChip agent="insight" />
            <span className="meta">LLM-written from the themes below · facts and quotes are from the data</span>
          </div>
          <p className="leading-relaxed">{report.summary}</p>
        </div>
      )}
      <p className="leading-relaxed text-fg-2">
        {overview.text}{" "}
        {overdue.length} tasks are overdue{byDept[0] && <>, {Math.round((byDept[0][1] / overdue.length) * 100)}% of them in {byDept[0][0]}</>}
        {compliance.length > 0 && <>; {compliance.length} are mandatory or compliance items</>}.
        {topOwner && <> Most overdue work sits with the <b className="font-semibold text-fg">{topOwner[0] === "joiner" ? "joiners themselves" : topOwner[0]}</b> ({topOwner[1]}).</>}
        {snap.feedback.some((f) => f.rating !== null && f.rating <= 2) && <> At least one survey reports a confusing first week.</>}
      </p>
      {themes.length > 0 && (
        <div>
          <div className="label mb-3">Themes, with evidence</div>
          <ul className="space-y-3">
            {themes.map((t) => (
              <li key={t.id} className="panel p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <b className="font-semibold">{t.title}</b>
                  <span className="chip bg-neutral-soft">{t.mentions} mention{t.mentions > 1 ? "s" : ""}</span>
                </div>
                {t.evidence.slice(0, 2).map((e) => (
                  <p key={e.quote} className="mt-1.5 text-[14px] text-fg-2">
                    “{e.quote}” <span className="meta whitespace-nowrap">— {e.joiner}, {e.source}{e.rating ? ` · ${e.rating}/5` : ""}</span>
                  </p>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}
      {ai && report.interventions.length > 0 ? (
        <div>
          <div className="label mb-3">Recommended interventions · Analyst agent</div>
          <ol className="space-y-3">
            {report.interventions.map((x, i) => (
              <li key={x} className="flex gap-3">
                <span className="num grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 border-edge bg-accent-soft text-[14px]">{i + 1}</span>
                <p className="min-w-0 pt-0.5">{x}</p>
              </li>
            ))}
          </ol>
          <p className="meta mt-5">Suggestions only — reminders and plan changes go through the approval queue.</p>
        </div>
      ) : (
      <div>
        <div className="label mb-3">Recommended interventions</div>
        {attention.length === 0 ? (
          <Empty title="No interventions needed">Every joiner is on track and no big warning signal is open.</Empty>
        ) : (
          <ol className="space-y-4">
            {attention.slice(0, 3).map((a, i) => (
              <li key={a.joiner.id} className="flex gap-3">
                <span className="num grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 border-edge bg-accent-soft text-[14px]">{i + 1}</span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="font-semibold">{a.joiner.name}</b>
                    <HealthBadge health={a.health} name={a.joiner.name} />
                  </div>
                  <p className="mt-0.5 text-fg-2">{a.actions[0]}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
        <p className="meta mt-5">Proposals only — nothing is sent. Act on them from the approval queue.</p>
      </div>
      )}
    </div>
  );
}

function SummaryLabel({ snap }: { snap: Snapshot }) {
  const report = latestInsight(snap);
  if (report?.source === "llm") {
    return (
      <Tip content={<TipBody title="Analyst agent" lines={["Themes and quotes are picked by rules from real feedback.", "The LLM wrote the summary and interventions (one call per run, only when feedback changed)."]} />}>
        <button type="button" className="chip" style={{ background: "var(--agent-insight-soft)" }}>Analyst agent</button>
      </Tip>
    );
  }
  return (
    <Tip content={<TipBody title="Rules-based draft" lines={["Assembled from the rules. Run the agents with an LLM key set to get the Analyst agent's summary."]} />}>
      <button type="button" className="chip bg-neutral-soft">Rules-based draft</button>
    </Tip>
  );
}
