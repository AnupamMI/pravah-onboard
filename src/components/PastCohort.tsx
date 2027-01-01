"use client";
// Past-cohort learning in the views: HR's "What worked for past joiners" panel, the manager's mentor suggestion
// ("Book shadowing session") and go-live readiness (the manager decides), and the joiner's "Learn your role" card
// (mentor name and role only, the practice checklist with its sources, the AI learning plan). Nothing here adds a
// proposal to the approval queue. Every number comes from rules (src/lib/pastCohort.ts).
import { CalendarPlus, Check, GraduationCap, History, Sparkles, TimerReset, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import type { Employee, Snapshot } from "@/lib/types";
import { Empty, Modal, Section, Skeleton } from "./ui";

const LABEL = "Fictional earlier cohort (demo data)";

type Signal = { label: string; value: string; ok: boolean };
type Readiness = {
  score: number;
  benchmark: { score: number; n: number; scope: string };
  verdict: "ready" | "extend";
  extendDays: number;
  steps: string[];
  signals: Signal[];
  wentLive: string | null;
  note: string;
  decision: { action: "approved" | "extended"; by: string; days?: number } | null;
};
type Mentor = { id: string; name: string; designation: string; label: "mentor"; reason?: string; sameRole?: boolean; hr?: { review_rating: number; check_score: number; shadow_done_day: number | null; years_in_role: number } };
type PublicQ = { id: string; q: string; options: string[]; source: { section: string } };
type Plan = {
  doc_id: string;
  topics: { order: number; title: string; section: string; resource: { doc_id: string; title: string; section: string } }[];
  questions: PublicQ[];
  practice: { step: string; source: string }[];
  generated_by: "llm" | "rules";
  model: string | null;
  review: { verdict: "pass" | "fail"; reason: string; model: string | null } | null;
  saved: boolean;
  created_at: string | null;
};
type JoinerLearning = {
  id: string;
  name: string;
  designation: string;
  department: string;
  day: number | null;
  mentors: Mentor[];
  checklist: { step: string; source: string }[];
  plan: Plan | null;
  readiness: Readiness | null;
  shadowing: { date: string; start: string; end: string; title: string } | null;
};
type PatternRow = { id: string; scope: string; label: string; n: number; nWith: number; nWithout: number; pWith: number; pWithout: number; lift: number; early: boolean; sentence: string; source: "rules" | "llm" };
type View = { label: string; note?: string; role: string; cohortSize?: number; patterns?: PatternRow[]; joiners: JoinerLearning[] };

function useLearning(viewerId: string, stamp: string) {
  const { post } = useData();
  const [state, setState] = useState<{ key: string; view: View | null; error: string | null } | null>(null);
  const key = `${viewerId}|${stamp}`;
  const load = useCallback(
    () =>
      post<View>("/api/learning", { action: "view", actorId: viewerId }, { read: true })
        .then((view) => setState({ key, view, error: null }))
        .catch((e) => setState({ key, view: null, error: (e as Error).message })),
    [post, viewerId, key],
  );
  useEffect(() => {
    void load();
  }, [load]);
  return { view: state?.view ?? null, error: state?.error ?? null, loading: state?.key !== key, reload: load };
}

function useAct(viewerId: string, reload: () => void) {
  const { post, notify } = useData();
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (what: string, body: Record<string, unknown>, done: (r: Record<string, unknown>) => string) => {
    setBusy(what);
    try {
      const r = await post<Record<string, unknown>>("/api/learning", { actorId: viewerId, ...body });
      notify(done(r ?? {}), "approval");
      reload();
    } catch (e) {
      if (!(e as { conflict?: boolean }).conflict) notify((e as Error).message, "info");
    } finally {
      setBusy(null);
    }
  };
  return { busy, act };
}

const CohortChip = () => (
  <span className="chip bg-neutral-soft" data-cohort-label>
    <History className="h-3 w-3" aria-hidden /> {LABEL}
  </span>
);
const NotProof = () => <span className="chip bg-warn-soft">Correlation, not proof</span>;

// ------------------------------------------------------------------ HR: What worked for past joiners (the body; AiTab renders its Section)
export function WhatWorkedPanel({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { view, error, loading, reload } = useLearning(me.id, `${snap.stamp ?? ""}`);
  const { busy, act } = useAct(me.id, reload);
  const [all, setAll] = useState(false);
  const patterns = view?.patterns ?? [];
  const shown = all ? patterns : patterns.slice(0, 6);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <CohortChip />
        <NotProof />
        {view?.cohortSize ? <span className="meta">{view.cohortSize} past joiners · good outcome = a 90-day review of 4+ and still here at 12 months · onboarding behaviour and outcomes only — no age, gender, college or other personal attributes</span> : null}
        <button type="button" className="btn btn-sm ml-auto" disabled={!!busy || loading} onClick={() => act("explain", { action: "explain_patterns" }, (r) => (r.offline ? "AI offline — the rules sentences stay" : `${r.written ?? 0} sentence(s) reworded by AI; ${r.rejected ?? 0} failed the number check`))}>
          <Sparkles className="h-4 w-4" aria-hidden /> Plain English (AI)
        </button>
      </div>
      {loading ? (
        <Skeleton rows={3} />
      ) : error ? (
        <Empty title="Couldn't load the patterns">{error}</Empty>
      ) : !patterns.length ? (
        <Empty title="No patterns yet">Not enough past joiners for any behaviour to clear the minimum sample size.</Empty>
      ) : (
        <>
          <ul className="space-y-2" data-patterns>
            {shown.map((p) => (
              <li key={p.id} className="rounded-[10px] border-2 border-edge bg-raised p-3" data-pattern={p.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <b className="font-semibold">{p.label}</b>
                  <span className="chip bg-neutral-soft">{p.scope}</span>
                  {p.early && (
                    <span className="chip bg-warn-soft" title="Fewer than 10 people in a group: shown, but never used for recommendations, map tips or checklists" data-early>
                      Early signal (small sample)
                    </span>
                  )}
                  <span className="ml-auto flex flex-wrap gap-1.5 text-[13px]">
                    <span className="chip bg-accent-soft">lift {p.lift}×</span>
                    <span className="chip bg-neutral-soft">
                      {p.pWith}% vs {p.pWithout}%
                    </span>
                    <span className="chip bg-neutral-soft">
                      n = {p.nWith} + {p.nWithout}
                    </span>
                  </span>
                </div>
                <p className="mt-1.5 text-[14px] text-fg-2">
                  {p.sentence} {p.source === "llm" && <span className="meta">(AI wording, numbers checked)</span>}
                </p>
              </li>
            ))}
          </ul>
          <p className="meta mt-2">Early signals (fewer than 10 people in either group) are shown here only: recommendations, map tips and checklists use the patterns with 10+ in both groups.</p>
          {patterns.length > 6 && (
            <button type="button" className="btn btn-sm mt-3" onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `Show all ${patterns.length}`}
            </button>
          )}
        </>
      )}
      {view && view.joiners.length > 0 && <HrJoinerLearning joiners={view.joiners} />}
    </>
  );
}

function HrJoinerLearning({ joiners }: { joiners: JoinerLearning[] }) {
  const rows = joiners.filter((j) => j.mentors.length || j.readiness);
  if (!rows.length) return null;
  return (
    <div className="mt-5">
      <h4 className="font-semibold">Mentors and go-live readiness (HR only: scores and reviews)</h4>
      <ul className="mt-2 space-y-2">
        {rows.map((j) => (
          <li key={j.id} className="rounded-[10px] border-2 border-line p-3 text-[14px]" data-hr-learning={j.id}>
            <b>{j.name}</b> <span className="meta">· Day {j.day}</span>
            {j.mentors.length > 0 && (
              <div className="mt-1">
                Suggested mentors:{" "}
                {j.mentors.map((m, i) => (
                  <span key={m.id}>
                    {i ? "; " : ""}
                    {m.name} ({m.designation}{m.hr ? `, review ${m.hr.review_rating}/5, check ${m.hr.check_score}%, shadowing done Day ${m.hr.shadow_done_day ?? "—"}` : ""})
                  </span>
                ))}
              </div>
            )}
            {j.readiness && (
              <div className="mt-1">
                Readiness {j.readiness.score} vs {j.readiness.benchmark.score} for successful past {j.readiness.benchmark.scope} joiners ·{" "}
                {j.readiness.wentLive ? `went live ${formatDate(j.readiness.wentLive)}` : j.readiness.verdict === "ready" ? "estimate: ready" : `estimate: extend by ${j.readiness.extendDays} days`} · <span className="meta">{j.readiness.note}</span>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------ manager: mentor + readiness on the joiner card
export function JoinerLearningLine({ snap, me, joiner }: { snap: Snapshot; me: Employee; joiner: Employee }) {
  const { view, reload } = useLearning(me.id, `${snap.stamp ?? ""}`);
  const { busy, act } = useAct(me.id, reload);
  const [open, setOpen] = useState(false);
  const j = view?.joiners.find((x) => x.id === joiner.id);
  if (!j || (!j.mentors.length && !j.readiness && !j.shadowing)) return null;
  const first = joiner.name.split(" ")[0];
  const m = j.mentors[0];
  return (
    <div className="space-y-2 rounded-[10px] border-2 border-line p-3 text-[14px]" data-learning-line={joiner.id}>
      {j.shadowing ? (
        <p className="flex items-start gap-1.5">
          <Users className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" aria-hidden />
          <span>
            Shadowing booked: {j.shadowing.title} · {formatDate(j.shadowing.date)} {j.shadowing.start}–{j.shadowing.end}
          </span>
        </p>
      ) : m ? (
        <div data-mentor={m.id}>
          <p className="flex items-start gap-1.5">
            <Users className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" aria-hidden />
            <span>
              Suggested mentor: <b>{m.name}</b> ({m.designation}) <span className="chip bg-accent-soft">mentor</span>
              <span className="block text-fg-2">Why: {m.reason}</span>
            </span>
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-sm btn-primary" disabled={!!busy} onClick={() => act("book", { action: "book_shadowing", joinerId: joiner.id, mentorId: m.id }, (r) => `Shadowing booked for ${first}${(r.meeting as { date?: string })?.date ? ` on ${formatDate((r.meeting as { date: string }).date)}` : ""}`)}>
              <CalendarPlus className="h-4 w-4" aria-hidden /> Book shadowing session
            </button>
            <CohortChip />
          </div>
        </div>
      ) : null}
      {j.readiness && (
        <div className="flex flex-wrap items-center gap-2" data-readiness={j.readiness.verdict}>
          <GraduationCap className="h-4 w-4 text-accent-text" aria-hidden />
          <span>
            Go-live readiness: <b>{j.readiness.score}</b> <span className="meta">(successful past joiners: {j.readiness.benchmark.score}) · {j.readiness.note}</span>
          </span>
          <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
            {j.readiness.wentLive ? "See readiness" : "Review & decide"}
          </button>
        </div>
      )}
      {open && j.readiness && (
        <Modal title={`${first}'s go-live readiness`} onClose={() => setOpen(false)}>
          <ReadinessDetail r={j.readiness} first={first} canDecide={me.role === "manager" && joiner.manager_id === me.id} busy={!!busy} onDecide={(decision, days) => act("golive", { action: "go_live", joinerId: joiner.id, decision, days }, (res) => (res.decision === "approved" ? `${first} is live — approved by you` : `Go-live moved by ${res.days} days`)).then(() => setOpen(false))} />
        </Modal>
      )}
    </div>
  );
}

function ReadinessDetail({ r, first, canDecide, busy, onDecide }: { r: Readiness; first: string; canDecide: boolean; busy: boolean; onDecide: (d: "approve" | "extend", days?: number) => void }) {
  return (
    <div className="space-y-3 text-[14px]" data-readiness-detail>
      <p>
        Score <b>{r.score}</b> / 100 from the evidence below, compared with <b>{r.benchmark.score}</b>: what {r.benchmark.n} successful past {r.benchmark.scope === "All departments" ? "" : `${r.benchmark.scope} `}joiners had at Day 30.
      </p>
      <p className="flex flex-wrap gap-2">
        <span className="chip bg-warn-soft">{r.note}</span>
        <CohortChip />
      </p>
      <ul className="space-y-1">
        {r.signals.map((s) => (
          <li key={s.label} className="flex items-center gap-2">
            <span className={`chip ${s.ok ? "bg-ok-soft" : "bg-warn-soft"}`}>{s.ok ? "✓" : "!"}</span>
            {s.label}: <b>{s.value}</b>
          </li>
        ))}
      </ul>
      {r.wentLive ? (
        <p>
          {first} went live on {formatDate(r.wentLive)}.
        </p>
      ) : (
        <>
          <p>
            Recommendation: <b>{r.verdict === "ready" ? "ready to go live" : `extend by ${r.extendDays} days`}</b>
            {r.steps.length > 0 && ", with these steps:"}
          </p>
          {r.steps.length > 0 && (
            <ul className="list-disc pl-5">
              {r.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          )}
          {r.decision && (
            <p className="meta">
              Last decision: {r.decision.action === "approved" ? "go-live approved" : `extended by ${r.decision.days} days`} by {r.decision.by}
            </p>
          )}
          {canDecide ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => onDecide("approve")}>
                <Check className="h-4 w-4" aria-hidden /> Approve go-live
              </button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onDecide("extend", r.extendDays || 5)}>
                <TimerReset className="h-4 w-4" aria-hidden /> Extend by {r.extendDays || 5} days
              </button>
            </div>
          ) : (
            <p className="meta">{first}&apos;s manager decides. Never automatic.</p>
          )}
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ joiner: Learn your role
export function MyRoleLearning({ snap, me, onOpenDoc }: { snap: Snapshot; me: Employee; onOpenDoc?: (docId: string) => void }) {
  const { view, loading, reload } = useLearning(me.id, `${snap.stamp ?? ""}`);
  const { busy, act } = useAct(me.id, reload);
  const { post, notify } = useData();
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<{ score: number; total: number } | null>(null);
  const j = view?.joiners.find((x) => x.id === me.id);
  if (loading && !view) return null;
  if (!j || (!j.plan && !j.checklist.length)) return null;
  const plan = j.plan;
  const grade = async () => {
    try {
      const r = await post<{ score: number; total: number }>("/api/learning", { action: "grade_plan", actorId: me.id, joinerId: me.id, answers: (plan?.questions ?? []).map((q) => answers[q.id] ?? null) }, { read: true });
      setResult(r);
    } catch (e) {
      notify((e as Error).message, "info");
    }
  };
  return (
    <Section title="Learn your role" subtitle={`Your ${me.designation} learning plan, and what helped past joiners in ${me.department}`} icon={GraduationCap}>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="font-semibold">Learning plan</h4>
            {plan && <span className={`chip ${plan.generated_by === "llm" ? "bg-accent-soft" : "bg-neutral-soft"}`}>{plan.generated_by === "llm" ? "AI plan from the approved learning path" : "Rules plan from the approved learning path"}</span>}
            {plan?.review && <span className={`chip ${plan.review.verdict === "pass" ? "bg-ok-soft" : "bg-warn-soft"}`}>Check {plan.review.verdict === "pass" ? "passed the second-model review" : "failed the second review — pre-written check used"}</span>}
          </div>
          {plan ? (
            <ol className="mt-2 space-y-1.5 text-[14px]" data-plan={plan.generated_by}>
              {plan.topics.map((t) => (
                <li key={t.order} className="flex gap-2">
                  <b className="w-5 shrink-0">{t.order}.</b>
                  <span>
                    {t.title}{" "}
                    <button type="button" className="text-accent-text underline" onClick={() => onOpenDoc?.(t.resource.doc_id)}>
                      {t.resource.title} › {t.resource.section}
                    </button>
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="meta mt-2">No approved learning path for your department yet.</p>
          )}
          {plan && (
            <button type="button" className="btn btn-sm mt-3" disabled={!!busy} onClick={() => act("plan", { action: "generate_plan", joinerId: me.id }, (r) => (r.reason ? String(r.reason) : "Your AI learning plan is saved"))}>
              <Sparkles className="h-4 w-4" aria-hidden /> {plan.saved ? "Regenerate with AI" : "Make my plan with AI"}
            </button>
          )}
          {plan && plan.questions.length > 0 && (
            <div className="mt-4">
              <h4 className="font-semibold">Short check (practice)</h4>
              <ol className="mt-2 space-y-3 text-[14px]">
                {plan.questions.map((q, i) => (
                  <li key={q.id}>
                    <p>
                      {i + 1}. {q.q}
                    </p>
                    <div className="mt-1 grid gap-1">
                      {q.options.map((o, k) => (
                        <label key={k} className="flex items-center gap-2">
                          <input type="radio" name={`plan-${q.id}`} checked={answers[q.id] === k} onChange={() => setAnswers({ ...answers, [q.id]: k })} /> {o}
                        </label>
                      ))}
                    </div>
                  </li>
                ))}
              </ol>
              <div className="mt-2 flex items-center gap-2">
                <button type="button" className="btn btn-sm btn-primary" onClick={grade} disabled={Object.keys(answers).length < plan.questions.length}>
                  Check my answers
                </button>
                {result && (
                  <span data-plan-score>
                    {result.score} of {result.total} right · practice only, not your knowledge check
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
        <div>
          {j.mentors[0] && (
            <div className="mb-4" data-my-mentor>
              <h4 className="font-semibold">Someone to shadow</h4>
              <p className="mt-1 text-[14px]">
                <b>{j.mentors[0].name}</b> · {j.mentors[0].designation} <span className="chip bg-accent-soft">mentor</span>
              </p>
              {j.shadowing && (
                <p className="meta">
                  Booked by your manager: {formatDate(j.shadowing.date)} {j.shadowing.start}
                </p>
              )}
            </div>
          )}
          <h4 className="font-semibold">Practice checklist</h4>
          <p className="meta">What past joiners who onboarded well did. Correlation, not proof.</p>
          <ul className="mt-2 space-y-2 text-[14px]" data-checklist>
            {j.checklist.map((c) => (
              <li key={c.step}>
                {c.step}
                <span className="block text-[13px] text-fg-2">Source: {c.source}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3">
            <CohortChip />
          </div>
        </div>
      </div>
    </Section>
  );
}
