"use client";
// 90-day review pack: a one-page pack compiled from the data, an AI summary (check before use), and print → PDF.
import { plainOfflineReason } from "@/lib/offlineReason";
import { ArrowLeft, ClipboardCheck, Printer, Sparkles } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useData } from "@/lib/client/data";
import { dashboardFor } from "@/lib/client/identity";
import { formatDate, journeyDay } from "@/lib/dates";
import { BAND_LABEL } from "@/lib/health";
import { faceOf, PULSE } from "@/lib/pulse";
import { buildReviewPack, canSeeReview, reviewEligible, type ReviewPack, type ReviewSummary } from "@/lib/review";
import type { Employee, Snapshot } from "@/lib/types";
import { AppShell } from "./AppShell";
import { InfoButton } from "./Tip";
import { BAND_COLOR, BandChip, Bar, Empty, Skeleton } from "./ui";

/** "Prepare 90-day review" — shown to HR and the manager for joiners within 7 days of Day 90. */
export function PrepareReviewButton({ snap, viewer, joiner, className = "" }: { snap: Snapshot; viewer: Employee; joiner: Employee; className?: string }) {
  if (!reviewEligible(joiner, snap.today) || !canSeeReview(viewer, joiner)) return null;
  return (
    <Link href={`/review/${joiner.id}?as=${viewer.id}`} className={`btn-primary ${className}`}>
      <ClipboardCheck className="h-4 w-4" aria-hidden /> Prepare 90-day review
    </Link>
  );
}

export function ReviewPackPage({ joinerId }: { joinerId: string }) {
  const { snap } = useData();
  const params = useSearchParams();
  const viewer = snap?.employees.find((e) => e.id === (params.get("as") ?? "emp_meera") && (e.role === "hr" || e.role === "manager")) ?? snap?.employees.find((e) => e.role === "hr") ?? null;
  return (
    <AppShell me={viewer} plain>
      {snap && viewer && <ReviewView snap={snap} viewer={viewer} joinerId={joinerId} />}
    </AppShell>
  );
}

type SummaryState = { summary: ReviewSummary; source: "llm" | "rules"; cached: boolean; reason: string | null } | { error: string } | null;

function ReviewView({ snap, viewer, joinerId }: { snap: Snapshot; viewer: Employee; joinerId: string }) {
  const joiner = snap.employees.find((e) => e.id === joinerId && e.role === "joiner");
  const pack = joiner ? buildReviewPack(snap, joiner.id) : null;
  const [summary, setSummary] = useState<SummaryState>(null);
  const allowed = !!joiner && canSeeReview(viewer, joiner);

  useEffect(() => {
    if (!allowed) return;
    let live = true;
    fetch("/api/review", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actorId: viewer.id, joinerId }) })
      .then((r) => r.json())
      .then((j) => live && setSummary(j.result ?? { error: j.error ?? "Couldn't load the summary" }))
      .catch(() => live && setSummary({ error: "Couldn't reach the server" }));
    return () => {
      live = false;
    };
  }, [allowed, viewer.id, joinerId]);

  if (!joiner || !pack) return <Empty title="No review pack">This person isn&apos;t a joiner in the demo data.</Empty>;
  if (!allowed) return <Empty title="Not available">Only HR and {joiner.name.split(" ")[0]}&apos;s manager can open this review pack.</Empty>;

  const print = () => {
    // Print in the light theme (ink on paper), then restore.
    const html = document.documentElement;
    const theme = html.dataset.theme;
    html.dataset.theme = "light";
    const restore = () => {
      if (theme) html.dataset.theme = theme;
      window.removeEventListener("afterprint", restore);
    };
    window.addEventListener("afterprint", restore);
    window.print();
  };

  return (
    <article className="print-page mx-auto max-w-5xl space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Link href={dashboardFor(viewer)} className="btn">
          <ArrowLeft className="h-4 w-4" aria-hidden /> Back to dashboard
        </Link>
        <button type="button" className="btn-primary" onClick={print}>
          <Printer className="h-4 w-4" aria-hidden /> Download as PDF
        </button>
      </div>

      <header className="card">
        <div className="label">90-day review pack · prepared {formatDate(snap.today)} · for {viewer.name}</div>
        <h1 className="mt-1 text-[34px] leading-[40px] font-bold sm:text-[42px] sm:leading-[48px]">{pack.joiner.name}</h1>
        <p className="meta mt-1">
          {pack.joiner.designation} · {pack.joiner.department} · joined {formatDate(pack.joiner.joining_date)} · Day {pack.joiner.day} · manager {pack.manager ?? "—"} · buddy {pack.buddy ?? "—"}
        </p>
        <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Fact label="Progress" value={`${pack.progress}%`} sub={`expected ${pack.expected}%`} />
          <Fact label="Health" value={String(pack.health.score)} sub={pack.health.bandLabel} />
          <Fact label="Verified" value={`${pack.evidence.verified}/${pack.evidence.completed}`} sub={`${pack.evidence.selfReported} self-reported`} />
          <Fact label="Open items" value={String(pack.open.length)} sub={`${pack.open.filter((o) => o.overdueDays > 0).length} overdue`} />
        </div>
        <p className="meta mt-3">Health is an early-warning indicator from the rules, not a performance rating. Compiled automatically from the onboarding data.</p>
      </header>

      <Summary state={summary} />

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Block title="Completion by phase">
          <ul className="space-y-3">
            {pack.phases.map((p) => (
              <li key={p.key}>
                <div className="mb-1 flex justify-between gap-2">
                  <span className="font-semibold">{p.label}</span>
                  <span className="num">
                    {p.done}/{p.total} · {p.pct}%
                  </span>
                </div>
                <Bar pct={p.pct} label={p.label} />
              </li>
            ))}
          </ul>
          <p className="meta mt-3">
            {pack.evidence.verified} of {pack.evidence.completed} completed items verified (knowledge check, counterpart, HR or survey), {pack.evidence.selfReported} self-reported.
            {pack.evidence.selfReportedMandatory.length > 0 && <> Mandatory without evidence: {pack.evidence.selfReportedMandatory.join(", ")}.</>}
          </p>
        </Block>

        <Block title="Knowledge checks">
          {pack.checks.length ? (
            <ul className="divide-y-[1.5px] divide-line">
              {pack.checks.map((c) => (
                <li key={c.title} className="flex items-baseline justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="font-semibold">{c.title}</span>
                    <span className="meta block">{c.note ?? `${c.attempts} attempt${c.attempts === 1 ? "" : "s"}${c.date ? ` · ${formatDate(c.date)}` : ""}`}</span>
                  </span>
                  <span className={`chip ${c.passed ? "bg-ok-soft" : "bg-surface-2"}`}>{c.score !== null ? `${c.score}/${c.total}${c.passed ? " · passed" : ""}` : c.passed ? "Verified" : "Open"}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="meta">No knowledge checks in this plan.</p>
          )}
        </Block>

        <Block title="Health history">
          <HealthHistory pack={pack} />
        </Block>

        <Block title="Weekly pulse">
          {pack.pulse.trend.length ? (
            <>
              <div className="flex items-end gap-1.5" role="img" aria-label={`Pulse: ${pack.pulse.trend.map((t) => t.score).join(", ")} out of 5`}>
                {pack.pulse.trend.map((t) => (
                  <span key={t.week} className="flex w-8 flex-col items-center gap-1">
                    <span className="num text-[12px]">{t.score}</span>
                    <span className="w-full rounded-t-[3px] border border-edge" style={{ height: t.score * 11, background: t.score <= PULSE.LOW_MAX ? "var(--warn)" : "var(--accent)" }} />
                    <span className="meta text-[12px]">{formatDate(t.week).replace(/ \d{4}$/, "")}</span>
                  </span>
                ))}
              </div>
              <p className="mt-2">
                Average <b>{pack.pulse.average}/5</b>
                {pack.pulse.label && <> · {pack.pulse.label}</>} · latest {faceOf(pack.pulse.trend[pack.pulse.trend.length - 1].score).emoji}
              </p>
              {pack.pulse.blockers.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {pack.pulse.blockers.slice(-3).map((b) => (
                    <li key={b.week} className="meta">
                      Week of {formatDate(b.week)}: “{b.text}”
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p className="meta">No weekly pulse given yet.</p>
          )}
        </Block>
      </div>

      <Block title="Feedback & surveys">
        {pack.feedback.length ? (
          <ul className="space-y-3">
            {pack.feedback.map((f, i) => (
              <li key={i} className="border-l-4 border-line pl-3">
                <div className="meta">
                  {f.kind} · {f.author} · {formatDate(f.date)}
                  {f.rating !== null && <> · {f.rating}/5</>}
                </div>
                <blockquote>“{f.quote}”</blockquote>
              </li>
            ))}
          </ul>
        ) : (
          <p className="meta">No feedback or surveys yet.</p>
        )}
      </Block>

      <Block title="Open items">
        {pack.open.length ? (
          <ul className="divide-y-[1.5px] divide-line">
            {pack.open.map((o) => (
              <li key={o.title} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <span className="font-semibold">
                  {o.title}
                  {o.mandatory && <span className="meta font-normal"> · mandatory</span>}
                </span>
                <span className="meta">
                  {o.owner} · due {formatDate(o.due)}
                  {o.overdueDays > 0 && <b className="text-bad"> · {o.overdueDays}d late</b>}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="meta">Everything in the plan is done.</p>
        )}
      </Block>
    </article>
  );
}

function Summary({ state }: { state: SummaryState }) {
  return (
    <section className="card border-accent" aria-label="AI summary">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Sparkles className="h-5 w-5 text-accent-text" aria-hidden />
        <h2 className="text-[19px] leading-[26px] font-semibold">Summary</h2>
        {state && "summary" in state && (
          <span className={`chip ${state.source === "llm" ? "bg-accent-soft" : "bg-warn-soft"}`}>{state.source === "llm" ? "AI summary · check before use" : "Standard summary · AI offline"}</span>
        )}
        {state && "summary" in state && state.cached && <span className="chip bg-surface-2">cached</span>}
        <InfoButton k="review_pack" />
      </div>
      {!state ? (
        <Skeleton rows={3} className="h-10" />
      ) : "error" in state ? (
        <p className="text-bad" role="alert">
          {state.error}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          <div>
            <h3 className="label mb-2">Strengths</h3>
            <ul className="list-disc space-y-1.5 pl-5">
              {state.summary.strengths.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="label mb-2">Watch-outs</h3>
            {state.summary.watchOuts.length ? (
              <ul className="space-y-2">
                {state.summary.watchOuts.map((w) => (
                  <li key={w.text}>
                    <b>{w.text}</b>
                    <span className="meta block">Evidence: {w.evidence}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="meta">Nothing in the data calls for attention.</p>
            )}
          </div>
          <div>
            <h3 className="label mb-2">Talking points</h3>
            <ol className="list-decimal space-y-1.5 pl-5">
              {state.summary.talkingPoints.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ol>
          </div>
        </div>
      )}
      {state && "summary" in state && state.source === "rules" && state.reason && <p className="meta mt-3">AI offline — {plainOfflineReason(state.reason)}. This standard summary uses the same data.</p>}
    </section>
  );
}

function HealthHistory({ pack }: { pack: ReviewPack }) {
  return (
    <div>
      <div className="flex items-end gap-2" role="img" aria-label={`Health by day: ${pack.history.map((h) => `Day ${h.day} ${h.score}`).join(", ")}`}>
        {pack.history.map((h) => (
          <div key={h.date} className="flex flex-1 flex-col items-center justify-end gap-1">
            <span className="num text-[12px]">{h.score}</span>
            <span className="w-full max-w-10 rounded-t-[3px] border border-edge" style={{ height: Math.round((h.score / 100) * 72), background: BAND_COLOR[h.band] }} title={`Day ${h.day}: ${h.score} (${BAND_LABEL[h.band]})`} />
            <span className="meta text-[12px]">D{h.day}</span>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        Now: <BandChip band={pack.health.band} />
      </div>
      {pack.health.signals.filter((s) => s.points < 0).length > 0 && (
        <ul className="meta mt-2 space-y-0.5">
          {pack.health.signals
            .filter((s) => s.points < 0)
            .map((s) => (
              <li key={s.label}>
                {s.label} ({s.points}): {s.detail}
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card" aria-label={title}>
      <h2 className="mb-3 text-[19px] leading-[26px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Fact({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="panel p-3">
      <div className="label">{label}</div>
      <div className="num mt-1 text-[28px] leading-none">{value}</div>
      <div className="meta mt-1">{sub}</div>
    </div>
  );
}

/** A slim callout at the top of HR and manager dashboards when someone is within a week of Day 90. */
export function ReviewsDue({ snap, viewer, joiners }: { snap: Snapshot; viewer: Employee; joiners: Employee[] }) {
  const due = joiners.filter((j) => reviewEligible(j, snap.today) && canSeeReview(viewer, j));
  if (!due.length) return null;
  return (
    <div className="panel flex flex-col items-start gap-3 border-2 border-edge bg-accent-soft px-4 py-3 sm:flex-row sm:items-center" id="reviews-due">
      <ClipboardCheck className="hidden h-5 w-5 shrink-0 sm:block" aria-hidden />
      <span className="min-w-0 sm:flex-1">
        <b>90-day review coming up:</b>{" "}
        {due.map((j) => `${j.name} (Day ${journeyDay(j.joining_date!, snap.today)})`).join(", ")} — the pack is compiled from the data.
      </span>
      {due.map((j) => (
        <PrepareReviewButton key={j.id} snap={snap} viewer={viewer} joiner={j} className="btn-sm" />
      ))}
    </div>
  );
}
