"use client";
import { ExpectationPanel } from "./Checkins";
import { AlertTriangle, BarChart3, Grid3x3, ListChecks } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { SCALE } from "@/lib/scaleMeta";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { GlidePill } from "./Motion";
import { whenIdle } from "@/lib/client/afterPaint";
import { HEALTH_FILTERS, parseHealthFilter } from "@/lib/agents/plain";
import { X } from "lucide-react";
import { useAfterPaint } from "@/lib/client/afterPaint";
import { useData } from "@/lib/client/data";
import { useIdentity } from "@/lib/client/identity";
import { diffDays } from "@/lib/dates";
import { BAND_LABEL, type Band } from "@/lib/health";
import { HR_DEFAULT_SECTION, HR_TABS, hrSectionQuery, hrSectionTitle, isLegacyHrUrl, tabOfSection } from "@/lib/hrTabs";
import { useHrSection } from "./HrNav";
import { TAB_IMPORTS } from "./hr/tabImports";
import { overdueTrend } from "@/lib/rules";
import type { Employee, Phase, Snapshot } from "@/lib/types";
import { joinersOf, type JoinerSummary } from "@/lib/views";
import { PulseDetail, PulseSpark } from "./Pulse";
import { PrepareReviewButton, ReviewsDue } from "./ReviewPack";
import { SinceLastVisit } from "./PageNav";
import { EarlyExits } from "./ExitFlow";
import { headcount, headcountText, LEAVERS_NOTE } from "@/lib/exits";
import { AppShell } from "./AppShell";
import { DeptStackedBars, HealthGauge, OverdueTrend, statusCounts } from "./charts";
import { GroupedPending } from "./TaskList";
import { InfoButton, Tip, TipBody } from "./Tip";
import { Avatar, BAND_COLOR, BandChip, Empty, mainReason, Metric, MetricStrip, PageHeader, scoreSignals, Section, SectionsSkeleton, SegmentedTabs, useRememberedTab, WhyList } from "./ui";
import type { HrTabProps } from "./hr/types";

// Demo scale: ~200 synthetic joiners (src/lib/scale.ts), only loaded when HR switches to it — never on first paint.
const loadScale = () => import("./ScaleView");
/** Loads the scale view's code and builds its data ahead of the click (idle time, or hover / focus on the switch). */
const warmScale = (today: string) => void loadScale().then((m) => m.warmScale(today));
const ScaleView = dynamic(loadScale, {
  ssr: false,
  loading: () => <SectionsSkeleton label="Loading the demo scale view" className="min-h-[720px]" />,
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

/** The selected option's own ink background, until the gliding pill (GlidePill) has measured and takes over. */
// The selected option: --surface text on the ink pill — the opposite of ink in both themes (accent-fg is light in both).
const PILL_OWN = "bg-ink [[data-glide=ready]_&]:bg-transparent";

/** "Brief data (5)" ↔ "Demo scale": a URL switch (?data=scale), so a link or a reload keeps the view. */
function DataToggle({ scale, brief, today }: { scale: boolean; brief: number; today: string }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const href = (on: boolean) => {
    const next = new URLSearchParams(params.toString());
    for (const k of ["data", "dept", "person"]) next.delete(k);
    if (on) next.set("data", "scale");
    const q = next.toString();
    return q ? `${pathname}?${q}` : pathname;
  };
  const warm = () => warmScale(today);
  // Idle time on the brief view: get the scale view ready, so switching shows it at once.
  useEffect(() => {
    if (scale || typeof requestIdleCallback !== "function") return;
    const id = requestIdleCallback(() => warmScale(today), { timeout: 8000 });
    return () => cancelIdleCallback(id);
  }, [scale, today]);
  const opt = (on: boolean, label: string) => (
    <Link href={href(on)} scroll={false} data-glide-key={String(on)} onMouseEnter={on ? warm : undefined} onFocus={on ? warm : undefined} aria-current={scale === on ? "true" : undefined} className={`relative z-[1] rounded-[8px] px-3 py-2 text-[15px] font-semibold transition-colors ${scale === on ? `text-surface ${PILL_OWN}` : "text-fg hover:bg-muted"}`}>
      {label}
    </Link>
  );
  return (
    <nav aria-label="Which data to show" className="relative -mt-3 flex w-fit flex-wrap gap-1 rounded-[10px] border-2 border-edge bg-surface p-1">
      <GlidePill active={String(scale)} className="rounded-[8px] bg-ink" />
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
        <PageHeader eyebrow="HR · People Partner" title="Onboarding at scale" highlight="at scale" subtitle={`${me.name} · made-up sample data for a bigger company`} />
        <DataToggle scale brief={briefCount} today={snap.today} />
        <ScaleView today={snap.today} brief={briefCount} />
      </div>
    );
  return <BriefView snap={snap} me={me} toggle={<DataToggle scale={false} brief={briefCount} today={snap.today} />} />;
}

// The other groups load only when opened (their code and their sections); Overview renders straight away. While a
// group's code loads, one section-shaped skeleton holds the place of the one section that will appear.
const tabLoading = (label: string) =>
  function TabLoading() {
    return (
      <div data-hr-loading>
        <SectionsSkeleton label={`Loading ${label}`} sections={1} rows={6} className="min-h-[480px]" />
      </div>
    );
  };
const PeopleTab = dynamic(TAB_IMPORTS.people, { ssr: false, loading: tabLoading("People") });
const FeedbackTab = dynamic(TAB_IMPORTS.feedback, { ssr: false, loading: tabLoading("Feedback") });
const AiTab = dynamic(TAB_IMPORTS.ai, { ssr: false, loading: tabLoading("AI") });
const ToolsTab = dynamic(TAB_IMPORTS.tools, { ssr: false, loading: tabLoading("Tools") });

/** Show ONE section of the group's module: every other section card (and any wrapper that doesn't hold it) is hidden,
 *  and the wrappers around it lose their grid columns, so it gets the full width. Pieces that belong with a section
 *  (the headline numbers with Organisation overview) carry data-hr-with="<section id>". */
function oneSectionCss(id: string): string {
  const s = `[data-hr-one="${id}"]`;
  return [
    // (:has() looks only inside an element, so the section itself, as a direct child, is excluded by its id.)
    `${s} > :not(#${id}):not(:has(#${id})):not([data-hr-with~="${id}"]):not([data-hr-loading]){display:none!important}`,
    `${s} [data-section]:not(#${id}){display:none!important}`,
    `${s} :has(#${id}):not([data-section]){display:block!important}`,
  ].join("\n");
}

function BriefView({ snap, me, toggle }: { snap: Snapshot; me: Employee; toggle: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const section = useHrSection();
  const group = tabOfSection(section) ?? "overview";
  // An old link (?tab=people, #anonymous-questions): rewrite it to ?section= once, so refresh and back/forward agree.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (isLegacyHrUrl(params, location.hash)) router.replace(`${pathname}${hrSectionQuery(params, section)}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A new section starts at the top of the page (not on the first render, which keeps the browser's own position).
  const shown = useRef(section);
  useEffect(() => {
    if (shown.current === section) return;
    shown.current = section;
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [section]);
  // Idle time: load the other groups' code, so opening one is instant.
  useEffect(() => whenIdle(() => Object.values(TAB_IMPORTS).forEach((load) => void load()), 6000), []);
  // Exit flow: people leaving or not joining are left out of every average and count below (LEAVERS_NOTE).
  const everyone = joinersOf(snap);
  const all = everyone.filter((j) => !j.exit);
  const heads = headcount(everyone.map((j) => j.joiner.id), snap.exits ?? [], snap.today);
  const anyExit = all.length !== everyone.length;
  const props = { snap, me, all };
  const groupLabel = HR_TABS.find((t) => t.id === group)!.label;

  return (
    <div className="space-y-8" data-hr-section={section}>
      <PageHeader eyebrow="HR · People Partner" title="Onboarding overview" highlight="overview" subtitle={`${me.name} · all departments · ${anyExit ? headcountText(heads) : `${all.length} joiners in their first 90 days`}`} />
      {toggle}
      {anyExit && <p className="meta -mt-5">{LEAVERS_NOTE}</p>}
      <SinceLastVisit snap={snap} me={me} joinerIds={all.map((j) => j.joiner.id)} />
      <p className="sr-only" aria-live="polite">
        Showing {groupLabel}: {hrSectionTitle(section)}
      </p>
      <style>{oneSectionCss(section)}</style>
      <div className="space-y-8" data-hr-one={section}>
        {group === "overview" && <OverviewTab everyone={everyone} heads={heads} anyExit={anyExit} section={section} {...props} />}
        {group === "people" && <PeopleTab {...props} />}
        {group === "feedback" && <FeedbackTab {...props} />}
        {group === "ai" && <AiTab {...props} />}
        {group === "tools" && <ToolsTab {...props} />}
      </div>
    </div>
  );
}

function OverviewTab({ snap, me, all, everyone, heads, anyExit, section }: HrTabProps & { everyone: JoinerSummary[]; heads: ReturnType<typeof headcount>; anyExit: boolean; section: string }) {
  const avg = all.length ? Math.round(all.reduce((s, j) => s + j.progress, 0) / all.length) : 0;
  const overdue = all.flatMap((j) => j.overdue);
  const surveys = snap.feedback.filter((f) => f.kind.endsWith("_survey") && f.rating !== null);
  const avgSurvey = surveys.length ? (surveys.reduce((s, f) => s + f.rating!, 0) / surveys.length).toFixed(1) : "—";
  const depts = new Set(all.map((j) => j.joiner.department)).size;
  // What's on screen first; the sections further down mount a frame later (a tall placeholder keeps their place).
  const rest = useAfterPaint();
  return (
    <>
      {/* The headline numbers belong to Overview › Organisation overview (the default section). */}
      <div className="space-y-8" data-hr-with={HR_DEFAULT_SECTION}>
      <ReviewsDue snap={snap} viewer={me} joiners={all.map((j) => j.joiner)} />

      <MetricStrip>
        <Metric label="Joiners" value={all.length} unit="active" sub={anyExit ? headcountText(heads).replace(/^\d+ active · /, "") : `across ${depts} departments`} />
        <Metric label="Avg progress" value={avg} unit="%" sub="computed from tasks" info="progress" />
        <Metric label="Overdue" value={overdue.length} unit={overdue.length === 1 ? "task" : "tasks"} sub={`${overdue.filter((t) => t.mandatory).length} mandatory`} info="overdue" tone={overdue.length ? "bad" : undefined} />
        <Metric label="Survey score" value={avgSurvey} unit="/ 5" sub={`from ${surveys.length} survey${surveys.length === 1 ? "" : "s"}`} info="survey_score" />
      </MetricStrip>
      </div>

      <Section title="Organisation overview" subtitle="How many joiners are healthy, and whether late work is growing" icon={BarChart3} info="bands">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
          <BandSplit all={all} />
          <OverdueTrend data={overdueTrend(all.flatMap((j) => j.tasks), snap.today)} />
        </div>
      </Section>

      {!rest && section !== HR_DEFAULT_SECTION && (
        <div data-hr-loading>
          <SectionsSkeleton label="Loading this section" sections={1} rows={6} className="min-h-[480px]" />
        </div>
      )}
      {rest && (
        <>
      <Section title="Risks & onboarding health" subtitle="Everyone ranked by health, lowest first — pick a person to see why" icon={AlertTriangle} info="health">
        <Risks all={all} snap={snap} me={me} />
      </Section>

      <Section title="Phase-wise completion" subtitle="Each joiner by phase — darker means more done" icon={Grid3x3} info="phase_matrix">
        <Heatmap all={all} today={snap.today} />
      </Section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:gap-8">
        <Section title="Pending & overdue" subtitle="Work due this week or late — most at-risk first" icon={ListChecks} info="pending" className="lg:col-span-2">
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

      <EarlyExits snap={snap} />
        </>
      )}
    </>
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
  // Below 55% the number is dark, from 55% light; the ramp skips the mid-teal band (≈64–80% accent) where neither
  // text colour reaches 4.5:1 in the light theme.
  const cell = (pct: number) => `color-mix(in oklab, var(--accent) ${Math.round(pct < 55 ? 8 + pct * (52 / 55) : 80 + (pct - 55) * (12 / 45))}%, var(--muted))`;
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
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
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
        <Empty
          title="No one in Needs support right now"
          action={
            <button type="button" className="btn btn-sm" onClick={clearFilter}>
              Show everyone
            </button>
          }
        >
          Every joiner is On track or on Watch.
        </Empty>
      </>
    ) : (
      <Empty
        title="No joiners yet"
        action={
          <Link href={`/hr?as=${me.id}&section=add-joiner`} className="btn btn-sm">
            Add a joiner
          </Link>
        }
      >
        Health appears here once someone starts.
      </Empty>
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
