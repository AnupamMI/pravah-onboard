"use client";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { whoNeedsAttention } from "@/lib/attention";
import { useData } from "@/lib/client/data";
import { useIdentity } from "@/lib/client/identity";
import { diffDays } from "@/lib/dates";
import { BAND_LABEL, type Band } from "@/lib/health";
import { overdueTrend } from "@/lib/rules";
import type { Employee, Phase, Snapshot } from "@/lib/types";
import { joinersOf, type JoinerSummary } from "@/lib/views";
import { AppShell } from "./AppShell";
import { DeptStackedBars, HealthGauge, OverdueTrend, statusCounts } from "./charts";
import { Hover, HoverBody } from "./Hover";
import { ActivityPanel, FeedbackList } from "./shared";
import { GroupedPending } from "./TaskList";
import { TimeSlider } from "./TimeSlider";
import { Avatar, BAND_COLOR, BandChip, HealthBadge, Section, WhyList } from "./ui";

export function HrDashboard() {
  const { snap } = useData();
  const me = useIdentity(snap, "hr");
  return <AppShell me={me}>{snap && me && <HrView snap={snap} me={me} />}</AppShell>;
}

const PHASES: { key: Phase; label: string }[] = [
  { key: "pre", label: "Pre-joining" },
  { key: "onboarding", label: "Onboarding" },
  { key: "post", label: "Post" },
];
const BANDS: Band[] = ["on_track", "watch", "needs_support"];

function HrView({ snap, me }: { snap: Snapshot; me: Employee }) {
  const all = joinersOf(snap);
  const avg = all.length ? Math.round(all.reduce((s, j) => s + j.progress, 0) / all.length) : 0;
  const overdue = all.flatMap((j) => j.overdue);
  const surveys = snap.feedback.filter((f) => f.kind.endsWith("_survey") && f.rating !== null);
  const avgSurvey = surveys.length ? (surveys.reduce((s, f) => s + f.rating!, 0) / surveys.length).toFixed(1) : "—";

  return (
    <div className="space-y-6">
      <header>
        <p className="label">HR · People Partner</p>
        <h1 className="mt-1 text-2xl font-semibold sm:text-3xl">Onboarding overview</h1>
        <p className="mt-1 text-sm text-fg-2">{me.name} · all departments · {all.length} joiners</p>
      </header>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Section title="Organisation overview" className="lg:col-span-2">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Joiners" value={all.length} sub={`${new Set(all.map((j) => j.joiner.department)).size} departments`} />
            <Stat label="Avg progress" value={`${avg}%`} sub="computed from tasks" />
            <Stat label="Overdue tasks" value={overdue.length} sub={`${overdue.filter((t) => t.mandatory).length} mandatory`} tone={overdue.length ? "bad" : undefined} />
            <Stat label="Survey score" value={avgSurvey} sub={`${surveys.length} surveys · out of 5`} />
          </div>
          <div className="mt-6 grid gap-6 sm:grid-cols-2">
            <BandSplit all={all} />
            <OverdueTrend data={overdueTrend(all.flatMap((j) => j.tasks), snap.today)} />
          </div>
        </Section>
        <Section title="Time slider" hint="Demo control — move the simulated date and watch everything recompute">
          <TimeSlider snap={snap} me={me} />
        </Section>
      </div>

      <Section title="Phase-wise completion" hint="Employee × phase. Darker gold = more complete; a red outline means something in that phase is overdue. Hover a cell for details.">
        <Heatmap all={all} today={snap.today} />
      </Section>

      <Section title="Risks & onboarding health" hint="Health 0–100 from rules. Early-warning indicator, not a performance judgement.">
        <Risks all={all} />
      </Section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Section title="Pending & overdue" hint="Open items due within 7 days or late, top 3 per joiner" className="lg:col-span-2">
          <GroupedPending
            snap={snap}
            me={me}
            groups={[...all].sort((a, b) => a.health.score - b.health.score).map((s) => ({ joiner: s.joiner, health: s.health, tasks: s.tasks.filter((t) => t.status !== "completed" && diffDays(snap.today, t.due_date) <= 7) }))}
          />
        </Section>
        <Section title="Department trends" hint="Share of tasks by status, per department">
          <DeptStackedBars
            rows={[...new Set(all.map((j) => j.joiner.department))].map((d) => {
              const list = all.filter((j) => j.joiner.department === d);
              return { dept: d, counts: statusCounts(list.flatMap((j) => j.tasks), snap.today), avg: Math.round(list.reduce((s, j) => s + j.progress, 0) / list.length) };
            })}
          />
        </Section>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Section title="Feedback & survey insights" hint="Survey ratings and notes from managers and buddies">
          <SurveyInsights snap={snap} all={all} />
        </Section>
        <Section
          title="AI summary & recommended interventions"
          hint="Built from the rules today. The Insight agent and an LLM-written summary plug in here in a later step."
          className="lg:col-span-2"
          action={<span className="whitespace-nowrap rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-fg-3">Rules-based draft</span>}
        >
          <Summary all={all} snap={snap} />
        </Section>
      </div>

      <ActivityPanel snap={snap} limit={6} />
    </div>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string | number; sub?: string; tone?: "bad" }) {
  return (
    <div>
      <div className="text-xs text-fg-3">{label}</div>
      <div className={`mt-1 text-3xl font-semibold tracking-tight ${tone === "bad" ? "text-bad" : ""}`}>{value}</div>
      {sub && <div className="text-xs text-fg-3">{sub}</div>}
    </div>
  );
}

function BandSplit({ all }: { all: JoinerSummary[] }) {
  return (
    <div>
      <div className="mb-2 text-xs text-fg-3">Health bands</div>
      <div className="flex h-3 overflow-hidden rounded-full bg-surface-2">
        {BANDS.map((b) => {
          const people = all.filter((j) => j.health.band === b);
          if (!people.length) return null;
          return (
            <Hover
              key={b}
              as="span"
              className="block h-full"
              style={{ width: `${(people.length / all.length) * 100}%`, background: BAND_COLOR[b] }}
              label={`${BAND_LABEL[b]}: ${people.length}`}
              content={<HoverBody title={`${BAND_LABEL[b]}: ${people.length}`}>{people.map((p) => <div key={p.joiner.id}>{p.joiner.name} · {p.health.score}</div>)}</HoverBody>}
            >
              {null}
            </Hover>
          );
        })}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {BANDS.map((b) => (
          <div key={b}>
            <div className="text-xl font-semibold" style={{ color: BAND_COLOR[b] }}>{all.filter((j) => j.health.band === b).length}</div>
            <div className="text-[11px] text-fg-3">{BAND_LABEL[b]}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Heatmap({ all, today }: { all: JoinerSummary[]; today: string }) {
  const cell = (pct: number) => `color-mix(in oklab, var(--accent) ${Math.round(12 + pct * 0.78)}%, var(--surface-2))`;
  return (
    <div>
      <div className="grid grid-cols-[minmax(0,1.1fr)_repeat(3,minmax(0,1fr))] gap-1.5 text-xs sm:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))_minmax(0,0.9fr)] sm:gap-2">
        <div />
        {PHASES.map((p) => (
          <div key={p.key} className="pb-1 text-center font-medium text-fg-3">{p.label}</div>
        ))}
        <div className="hidden pb-1 text-center font-medium text-fg-3 sm:block">Health</div>
        {all.map((j) => (
          <div key={j.joiner.id} className="contents">
            <div className="flex min-w-0 items-center gap-2 py-1">
              <span className="hidden sm:block">
                <Avatar person={j.joiner} size={26} />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 truncate text-sm font-medium">
                  <span className="h-2 w-2 shrink-0 rounded-full sm:hidden" style={{ background: BAND_COLOR[j.health.band] }} title={BAND_LABEL[j.health.band]} />
                  <span className="truncate sm:hidden">{j.joiner.name.split(" ")[0]}</span>
                  <span className="hidden truncate sm:inline">{j.joiner.name}</span>
                </div>
                <div className="truncate text-[11px] text-fg-3">Day {j.day}<span className="hidden sm:inline"> · {j.joiner.department}</span></div>
              </div>
            </div>
            {PHASES.map((p) => {
              const ph = j.phases[p.key];
              const late = j.overdue.filter((t) => t.phase === p.key);
              return (
                <Hover
                  key={p.key}
                  as="div"
                  className="grid min-h-11 place-items-center rounded-lg text-sm font-semibold"
                  style={{ background: cell(ph.pct), color: ph.pct >= 60 ? "var(--accent-fg)" : "var(--fg)", boxShadow: late.length ? "inset 0 0 0 2px var(--bad)" : undefined }}
                  label={`${j.joiner.name}, ${p.label}: ${ph.pct}%${late.length ? `, ${late.length} overdue` : ""}`}
                  content={
                    <HoverBody title={`${j.joiner.name} · ${p.label}`} rows={[["Complete", `${ph.pct}% (${ph.done}/${ph.total} done)`], ["Overdue", late.length ? `${late.length}` : "none"]]}>
                      {late.length > 0 && <ul className="text-bad">{late.slice(0, 4).map((t) => <li key={t.id}>• {t.title} ({diffDays(t.due_date, today)}d)</li>)}</ul>}
                    </HoverBody>
                  }
                >
                  {ph.pct}%
                </Hover>
              );
            })}
            <div className="hidden place-items-center sm:grid">
              <BandChip band={j.health.band} />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3 text-[11px] text-fg-3">
        <span className="inline-flex items-center gap-1.5">
          0% <span className="h-2.5 w-20 rounded-full" style={{ background: `linear-gradient(90deg, ${cell(0)}, ${cell(100)})` }} /> 100%
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded" style={{ boxShadow: "inset 0 0 0 2px var(--bad)" }} /> Overdue in phase
        </span>
      </div>
    </div>
  );
}

function Risks({ all }: { all: JoinerSummary[] }) {
  const sorted = [...all].sort((a, b) => a.health.score - b.health.score);
  const [sel, setSel] = useState<string | null>(null);
  const current = sorted.find((s) => s.joiner.id === sel) ?? sorted[0];
  if (!current) return null;
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_minmax(0,340px)]">
      <ul className="space-y-1">
        {sorted.map((s) => {
          const active = s.joiner.id === current.joiner.id;
          return (
            <li key={s.joiner.id}>
              <button type="button" onClick={() => setSel(s.joiner.id)} aria-pressed={active} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${active ? "bg-surface-2" : "hover:bg-surface-2/60"}`}>
                <span className="w-32 shrink-0 truncate text-sm font-medium sm:w-40">{s.joiner.name}</span>
                <span className="relative h-2 flex-1 overflow-hidden rounded-full bg-surface-2">
                  <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${s.health.score}%`, background: BAND_COLOR[s.health.band] }} />
                </span>
                <span className="w-8 shrink-0 text-right text-sm font-semibold">{s.health.score}</span>
                <span className="hidden w-28 shrink-0 sm:block">
                  <BandChip band={s.health.band} />
                </span>
              </button>
              {active && s.health.signals[0] && <p className="px-3 pb-1 text-xs text-fg-3 lg:hidden">Top signal: {s.health.signals[0].label} — {s.health.signals[0].detail}</p>}
            </li>
          );
        })}
      </ul>
      <div className="rounded-2xl bg-surface-2/60 p-5">
        <div className="mb-3 text-center text-sm font-semibold">{current.joiner.name}</div>
        <HealthGauge health={current.health} />
        <div className="mt-4 text-xs">
          <WhyList health={current.health} />
        </div>
      </div>
    </div>
  );
}

function SurveyInsights({ snap, all }: { snap: Snapshot; all: JoinerSummary[] }) {
  const ids = all.map((j) => j.joiner.id);
  const low = snap.feedback.filter((f) => ids.includes(f.employee_id) && f.rating !== null && f.rating <= 2);
  return (
    <div className="space-y-5">
      {low.length > 0 && (
        <div className="rounded-xl bg-bad-soft p-3">
          <div className="text-xs font-semibold text-bad">{low.length} low rating{low.length > 1 ? "s" : ""} (≤ 2/5)</div>
          {low.map((f) => (
            <p key={f.id} className="mt-1 text-sm text-fg-2">
              <b className="font-medium text-fg">{snap.employees.find((e) => e.id === f.employee_id)?.name}:</b> “{f.text}”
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
  const onTrack = all.filter((j) => j.health.band === "on_track").length;

  return (
    <div className="space-y-5">
      <div className="flex gap-3">
        <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" aria-hidden />
        <p className="text-sm leading-relaxed text-fg-2">
          {onTrack} of {all.length} joiners are on track. {attention.length > 0 && <>{attention.map((a) => a.joiner.name.split(" ")[0]).join(" and ")} need{attention.length === 1 ? "s" : ""} attention. </>}
          {overdue.length} tasks are overdue{byDept[0] && <>, {Math.round((byDept[0][1] / overdue.length) * 100)}% of them in {byDept[0][0]}</>}
          {compliance.length > 0 && <>; {compliance.length} are mandatory or compliance items</>}.
          {topOwner && <> Most overdue work sits with the <b className="font-medium text-fg">{topOwner[0] === "joiner" ? "joiners themselves" : topOwner[0]}</b> ({topOwner[1]}).</>}
          {snap.feedback.some((f) => f.rating !== null && f.rating <= 2) && <> At least one survey reports a confusing first week.</>}
        </p>
      </div>
      <div>
        <div className="label mb-2">Recommended interventions</div>
        {attention.length === 0 ? (
          <p className="text-sm text-fg-3">None — keep going.</p>
        ) : (
          <ol className="space-y-3">
            {attention.slice(0, 3).map((a, i) => (
              <li key={a.joiner.id} className="flex gap-3 text-sm">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent-text">{i + 1}</span>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="font-medium">{a.joiner.name}</b>
                    <HealthBadge health={a.health} name={a.joiner.name} />
                  </div>
                  <p className="mt-0.5 text-fg-2">{a.actions[0]}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
        <p className="mt-4 text-xs text-fg-3">Proposals only — nothing is sent. Approval queue and agents arrive with the agent team.</p>
      </div>
    </div>
  );
}
