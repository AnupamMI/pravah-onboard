"use client";
// Round 3 check-ins: pre-joining expectations, the four survey checkpoints (Week 1 · Day 30 · Day 60 · Day 90),
// the expectation check managers and HR see, and the manager's success measures.
import { CheckCircle2, ChevronRight, ClipboardList, FileText, Lock, Scale, Sparkles, Target } from "lucide-react";
import { useEffect, useState } from "react";
import { useData } from "@/lib/client/data";
import { CHECKPOINTS, checkpointState, checkpointSummaries, CHOICE_LABEL, DAY60_QUESTIONS, opensIn, WEEK1_QUESTIONS, type CheckpointState, type Choice } from "@/lib/checkins";
import { formatDate } from "@/lib/dates";
import { surveyResubmittable } from "@/lib/rules";
import { alignment, ALIGNMENT_LABEL, EXPECT, EXPECTATION_QUESTIONS, latestExpectations, ROLE_MATCH_Q, successMeasures, type Alignment, type Difference } from "@/lib/expectations";
import type { Answers, Employee, Snapshot } from "@/lib/types";
import { FeedbackForm } from "./shared";
import { Tip, TipBody } from "./Tip";
import { Empty, Skeleton, Tag } from "./ui";

const first = (n: string) => n.split(" ")[0];

function Scale5({ value, onChange, label }: { value: number | null; onChange: (n: number) => void; label: string }) {
  return (
    <div className="flex gap-1.5" role="radiogroup" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} of 5`}
          onClick={() => onChange(n)}
          className={`num h-11 w-11 rounded-[10px] border-2 border-edge text-base transition-colors ${value === n ? "bg-accent text-accent-fg" : "bg-raised text-fg hover:bg-surface-2"}`}
        >
          {n}
        </button>
      ))}
    </div>
  );
}

function useSubmit(me: Employee, joiner: Employee, onDone?: () => void) {
  const { post } = useData();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const send = async (body: { kind: string; rating?: number | null; text?: string; answers?: Answers | null }) => {
    setBusy(true);
    setErr(null);
    try {
      await post("/api/feedback", { actorId: me.id, employeeId: joiner.id, rating: body.rating ?? null, text: body.text ?? "", answers: body.answers ?? null, kind: body.kind });
      onDone?.();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, send };
}

const Err = ({ err }: { err: string | null }) => (err ? <span className="text-[14px] font-medium text-bad" role="alert">{err}</span> : null);

/** The three expectation questions (pre-joining, and again inside the Day-30 survey). */
function ExpectationFields({ value, onChange, before }: { value: Record<string, string>; onChange: (v: Record<string, string>) => void; before?: Answers | null }) {
  return (
    <div className="space-y-3">
      {EXPECTATION_QUESTIONS.map((q) => (
        <label key={q.key} className="block">
          <span className="font-semibold">{q.q}</span>
          {before?.[q.key] ? <span className="meta block">Before you joined you wrote: “{String(before[q.key])}”</span> : null}
          <textarea className="input mt-1.5 min-h-16" maxLength={EXPECT.ANSWER_MAX} value={value[q.key] ?? ""} onChange={(e) => onChange({ ...value, [q.key]: e.target.value })} />
        </label>
      ))}
    </div>
  );
}

/** Pre-joining expectation check (part of the pre-joining steps). Shown before Day 0, or in the first month if missed. */
export function ExpectationsCard({ snap, me }: { snap: Snapshot; me: Employee }) {
  const [v, setV] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const { busy, err, send } = useSubmit(me, me, () => setSaved(true));
  const state = checkpointState("expectations", me, [], snap.feedback, snap.today);
  const mine = snap.feedback.find((f) => f.employee_id === me.id && f.kind === "expectations");
  const started = !!me.joining_date && me.joining_date <= snap.today;
  if (mine && started && !saved) return null; // answered before Day 0: nothing more to say on the dashboard
  if (mine || saved) {
    return (
      <div className="panel flex flex-wrap items-center gap-3 px-4 py-3" id="expectations">
        <CheckCircle2 className="h-5 w-5 shrink-0 text-ok" aria-hidden />
        <span className="font-semibold">Your expectations are saved.</span>
        <span className="meta">We&apos;ll ask the same three questions again in the Day-30 survey, to see how the role compares.</span>
      </div>
    );
  }
  if (state.state !== "open") return null;
  return (
    <section className="card border-accent" id="expectations" aria-labelledby="exp-title">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] border-2 border-edge bg-accent-soft text-accent-text" aria-hidden>
          <Target className="h-5 w-5" strokeWidth={2.2} />
        </span>
        <div className="min-w-0">
          <h2 id="exp-title" className="text-[19px] leading-[26px] font-semibold">Before you start: what do you expect?</h2>
          <p className="meta mt-0.5">Three short questions, part of your pre-joining steps. Your manager and People Partner see the answers, so they can make sure the role matches what you expect.</p>
        </div>
      </div>
      <div className="mt-4">
        <ExpectationFields value={v} onChange={setV} />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={busy || !v.work?.trim() || !v.success?.trim()} onClick={() => send({ kind: "expectations", answers: v })}>
          {busy ? "Saving…" : "Save my expectations"}
        </button>
        <span className="meta">Takes about two minutes.</span>
        <Err err={err} />
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------- survey checkpoints

function Week1Form({ me, onDone }: { me: Employee; onDone: () => void }) {
  const [a, setA] = useState<Record<string, Choice>>({});
  const [text, setText] = useState("");
  const { busy, err, send } = useSubmit(me, me, onDone);
  return (
    <div className="space-y-4">
      <div className="text-[19px] leading-[26px] font-semibold">Week-1 check-in</div>
      {WEEK1_QUESTIONS.map((q) => (
        <fieldset key={q.key}>
          <legend className="mb-1.5 font-semibold">{q.q}</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={q.q}>
            {(Object.keys(CHOICE_LABEL) as Choice[]).map((c) => (
              <button key={c} type="button" role="radio" aria-checked={a[q.key] === c} onClick={() => setA({ ...a, [q.key]: c })} className={`btn ${a[q.key] === c ? "bg-accent-soft" : ""}`}>
                {CHOICE_LABEL[c]}
              </button>
            ))}
          </div>
        </fieldset>
      ))}
      <textarea className="input min-h-16" maxLength={2000} placeholder="Anything that would help next week? (optional)" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={busy || WEEK1_QUESTIONS.some((q) => !a[q.key])} onClick={() => send({ kind: "week1_checkin", text, answers: a })}>
          {busy ? "Saving…" : "Send check-in"}
        </button>
        <Err err={err} />
      </div>
    </div>
  );
}

function Day30Form({ snap, me, onDone }: { snap: Snapshot; me: Employee; onDone: () => void }) {
  const [rating, setRating] = useState<number | null>(null);
  const [roleMatch, setRoleMatch] = useState<number | null>(null);
  const [exp, setExp] = useState<Record<string, string>>({});
  const [text, setText] = useState("");
  const { busy, err, send } = useSubmit(me, me, onDone);
  const before = snap.feedback.find((f) => f.employee_id === me.id && f.kind === "expectations")?.answers ?? null;
  return (
    <div className="space-y-4">
      <div>
        <div className="text-[19px] leading-[26px] font-semibold">How is your onboarding going?</div>
        <p className="meta mt-0.5">Your answers go to your manager and People Partner.</p>
      </div>
      <fieldset>
        <legend className="label mb-2">How was your first month? (1 = poor, 5 = great)</legend>
        <Scale5 value={rating} onChange={setRating} label="First month rating" />
      </fieldset>
      <textarea className="input min-h-20" maxLength={2000} placeholder="What went well? What was confusing?" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="rounded-[12px] border-[1.5px] border-line p-3">
        <div className="mb-2 font-semibold">Expectation check — the same three questions as before you joined</div>
        <ExpectationFields value={exp} onChange={setExp} before={before} />
        <fieldset className="mt-3">
          <legend className="mb-1.5 font-semibold">{ROLE_MATCH_Q} (1 = very different, 5 = exactly)</legend>
          <Scale5 value={roleMatch} onChange={setRoleMatch} label={ROLE_MATCH_Q} />
        </fieldset>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={busy || rating === null} onClick={() => send({ kind: "day30_survey", rating, text, answers: { ...exp, role_match: roleMatch } })}>
          {busy ? "Saving…" : "Submit survey"}
        </button>
        <Err err={err} />
      </div>
    </div>
  );
}

function Day60Form({ me, onDone }: { me: Employee; onDone: () => void }) {
  const [a, setA] = useState<Record<string, number | string | null>>({});
  const { busy, err, send } = useSubmit(me, me, onDone);
  return (
    <div className="space-y-4">
      <div className="text-[19px] leading-[26px] font-semibold">60-Day Survey</div>
      {DAY60_QUESTIONS.map((q) =>
        q.type === "scale" ? (
          <fieldset key={q.key}>
            <legend className="mb-1.5 font-semibold">{q.q} (1–5)</legend>
            <Scale5 value={(a[q.key] as number) ?? null} onChange={(n) => setA({ ...a, [q.key]: n })} label={q.q} />
          </fieldset>
        ) : (
          <label key={q.key} className="block">
            <span className="font-semibold">{q.q}</span>
            <textarea className="input mt-1.5 min-h-16" maxLength={EXPECT.ANSWER_MAX} value={(a[q.key] as string) ?? ""} onChange={(e) => setA({ ...a, [q.key]: e.target.value })} />
          </label>
        ),
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={busy || !a.integration || !a.confidence} onClick={() => send({ kind: "day60_survey", text: String(a.blockers ?? ""), answers: a })}>
          {busy ? "Saving…" : "Submit survey"}
        </button>
        <Err err={err} />
      </div>
    </div>
  );
}

function stateLine(c: CheckpointState, today: string): string {
  if (c.state === "done") {
    const a = c.answer;
    if (!a) return "Submitted";
    if (a.kind === "week1_checkin") return `Submitted — ${WEEK1_QUESTIONS.map((q) => CHOICE_LABEL[a.answers?.[q.key] as Choice] ?? "—").join(" · ")}`;
    return a.rating !== null ? `Submitted — you rated it ${a.rating}/5` : "Submitted";
  }
  if (c.state === "locked") return c.opens ? `Locked until ${formatDate(c.opens)} (in ${opensIn(c, today)} days)` : "Locked";
  if (c.state === "closed") return "Closed — it was open until " + (c.due ? formatDate(c.due) : "");
  return c.due ? `Open now — please answer by ${formatDate(c.due)}` : "Open now";
}

/** The four checkpoints as open / locked / done cards (the Day-30/Day-90 pattern, for all four). */
export function CheckpointCards({ snap, me }: { snap: Snapshot; me: Employee }) {
  const [form, setForm] = useState<string | null>(null);
  const cards = CHECKPOINTS.map((c) => checkpointState(c.kind, me, snap.tasks, snap.feedback, snap.today));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {cards.map((c) => (
          <div key={c.kind} className={`panel p-4 ${c.state === "open" ? "border-2 border-edge bg-accent-soft" : ""}`}>
            <div className="flex items-center gap-2 font-semibold">
              {c.state === "done" ? <CheckCircle2 className="h-4 w-4 text-ok" aria-hidden /> : c.state === "open" ? <FileText className="h-4 w-4 text-accent-text" aria-hidden /> : <Lock className="h-4 w-4 text-fg-2" aria-hidden />}
              {c.title}
            </div>
            <p className="meta mt-1">{stateLine(c, snap.today)}</p>
            {c.state === "open" && form !== c.kind && (
              <button type="button" className="btn-primary mt-3" onClick={() => setForm(c.kind)}>
                {c.kind === "week1_checkin" ? "Start the check-in" : "Take the survey"}
              </button>
            )}
            {/* Day-30: answer again if the month changed — the latest answer counts, earlier ones stay in the history. */}
            {c.kind === "day30_survey" && c.state === "done" && form !== c.kind && surveyResubmittable("day30_survey", snap.tasks.filter((t) => t.employee_id === me.id), snap.today) && (
              <>
                <p className="meta mt-1">Your latest answer counts; earlier ones stay in your history.</p>
                <button type="button" className="btn mt-3" onClick={() => setForm(c.kind)}>
                  Update my answers
                </button>
              </>
            )}
          </div>
        ))}
      </div>
      {form && (
        <div className="panel p-4">
          {form === "week1_checkin" && <Week1Form me={me} onDone={() => setForm(null)} />}
          {form === "day30_survey" && <Day30Form snap={snap} me={me} onDone={() => setForm(null)} />}
          {form === "day60_survey" && <Day60Form me={me} onDone={() => setForm(null)} />}
          {form === "day90_survey" && <FeedbackForm me={me} joiner={me} kind="day90_survey" title="How was your onboarding?" hint="Your answers go to your manager and People Partner." onDone={() => setForm(null)} />}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------- expectation check

const STATUS_TONE = { aligned: "ok", partly: "warn", gap: "bad" } as const;

export function AlignmentChip({ a }: { a: Alignment | null }) {
  if (!a) return <span className="meta">Not yet</span>;
  return (
    <Tip content={<TipBody title={`Expectation check: ${ALIGNMENT_LABEL[a.status]}`} lines={[...a.why, "Status from the rules; the wording below is AI or rules."]} />}>
      <button type="button" className="rounded-[8px]">
        <Tag tone={STATUS_TONE[a.status]}>{ALIGNMENT_LABEL[a.status]}</Tag>
      </button>
    </Tip>
  );
}

interface ExpectationResult {
  summary: string;
  differences: Difference[];
  source: "llm" | "rules";
  cached: boolean;
  reason: string | null;
}

/** Manager / HR: expectation vs reality for one joiner. Status by rules; summary by one cached LLM call (rules fallback). */
/** `wide`: the differences as a full-width two-column table (HR detail tab); otherwise stacked cards (modals, narrow panels). */
export function ExpectationPanel({ snap, viewer, joiner, wide = false }: { snap: Snapshot; viewer: Employee; joiner: Employee; wide?: boolean }) {
  const { post } = useData();
  const a = alignment(snap.feedback, joiner.id, (id) => snap.employees.find((e) => e.id === id)?.name ?? id);
  const fp = a ? JSON.stringify([a.status, a.expectations, a.measures, a.roleMatch]) : "";
  const [res, setRes] = useState<{ fp: string; r: ExpectationResult } | null>(null);
  useEffect(() => {
    if (!a) return;
    let live = true;
    post<ExpectationResult>("/api/expectations", { actorId: viewer.id, joinerId: joiner.id })
      .then((r) => live && setRes({ fp, r }))
      .catch(() => live && setRes({ fp, r: { summary: "", differences: a.differences, source: "rules", cached: false, reason: "Couldn't reach the server" } }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fp, viewer.id, joiner.id]);
  const exp = latestExpectations(snap.feedback, joiner.id);
  const sm = successMeasures(snap.feedback, joiner.id);
  if (!a) {
    return (
      <p className="meta">
        {!exp ? `${first(joiner.name)} hasn't answered the expectation questions yet.` : "Success measures aren't written yet — add them to compare with what the joiner expects."}
      </p>
    );
  }
  const r = res?.fp === fp ? res.r : null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <AlignmentChip a={a} />
        {r && (r.source === "llm" ? <span className="chip">AI summary · check before use</span> : <span className="chip bg-warn-soft">Standard summary{r.reason ? " · AI offline" : ""}</span>)}
        {r?.cached && <span className="chip">cached</span>}
        <span className="meta">Compared: {a.basis === "day30" ? "Day-30 answers" : "pre-joining answers"} vs success measures by {a.measuresBy}</span>
      </div>
      {r ? r.summary && <p className="text-fg-2">{r.summary}</p> : <Skeleton rows={1} className="h-5" />}
      {(r?.differences ?? a.differences).length > 0 && wide && (
        <div className="overflow-x-auto rounded-[10px] border-[1.5px] border-line">
          <table className="w-full min-w-[520px] table-fixed text-left text-[15px] leading-[1.5]">
            <thead className="bg-raised">
              <tr>
                <th scope="col" className="label w-1/2 px-4 py-2 font-semibold">{first(joiner.name)} expected</th>
                <th scope="col" className="label w-1/2 border-l-[1.5px] border-line px-4 py-2 font-semibold">Success measures say</th>
              </tr>
            </thead>
            <tbody className="divide-y-[1.5px] divide-line border-t-[1.5px] border-line">
              {(r?.differences ?? a.differences).map((d, i) => (
                <tr key={i} className="align-top">
                  <td className="px-4 py-2.5">{d.expected ? `“${d.expected}”` : <span className="meta">— not mentioned</span>}</td>
                  <td className="border-l-[1.5px] border-line px-4 py-2.5">{d.measures ? `“${d.measures}”` : <span className="meta">— not mentioned</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(r?.differences ?? a.differences).length > 0 && !wide && (
        <ul className="space-y-2">
          {(r?.differences ?? a.differences).map((d, i) => (
            <li key={i} className="grid grid-cols-1 gap-1 rounded-[10px] border-[1.5px] border-line p-2.5 text-[14px] leading-5 sm:grid-cols-2">
              <span>
                <span className="label block">{first(joiner.name)} expected</span>
                {d.expected ? `“${d.expected}”` : <span className="meta">— not mentioned</span>}
              </span>
              <span>
                <span className="label block">Success measures say</span>
                {d.measures ? `“${d.measures}”` : <span className="meta">— not mentioned</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {a.expectations.unsure && <p className="meta">Most unsure about: “{a.expectations.unsure}”</p>}
      {sm && (
        <details className="group">
          <summary className="inline-flex min-h-10 cursor-pointer list-none items-center gap-1 rounded-[8px] text-[14px] font-semibold text-accent-text">
            <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden /> Show full success measures
          </summary>
          <p className="meta mt-1">
            Written by {a.measuresBy}, {formatDate(sm.created_at.slice(0, 10))}: “{sm.text}”
          </p>
        </details>
      )}
    </div>
  );
}

/** Manager: write or update the success measures (compared with the joiner's expectations). */
export function SuccessMeasuresForm({ snap, me, joiner, onDone }: { snap: Snapshot; me: Employee; joiner: Employee; onDone?: () => void }) {
  const current = successMeasures(snap.feedback, joiner.id);
  const [text, setText] = useState(current?.text ?? "");
  const { busy, err, send } = useSubmit(me, joiner, onDone);
  return (
    <div className="space-y-3">
      <div>
        <div className="text-[19px] leading-[26px] font-semibold">Success measures for {first(joiner.name)}</div>
        <p className="meta mt-0.5">What success looks like at Day 30, 60 and 90 — compared with what {first(joiner.name)} expects. Marking the “Success Measures Defined” task done is separate.</p>
      </div>
      <textarea className="input min-h-24" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Ship 3 production features by Day 60. Review teammates' pull requests every week." />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={busy || text.trim().length < 10 || text.trim() === current?.text} onClick={() => send({ kind: "success_measures", text })}>
          {busy ? "Saving…" : current ? "Update success measures" : "Save success measures"}
        </button>
        <Err err={err} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------- HR checkpoint summary

/** HR "Feedback & survey insights": all four checkpoints, response rate, average, and the lowest answer as evidence. */
export function CheckpointInsights({ snap, joiners }: { snap: Snapshot; joiners: Employee[] }) {
  const rows = checkpointSummaries(joiners, snap.tasks, snap.feedback, snap.today);
  const aligned = joiners.map((j) => ({ j, a: alignment(snap.feedback, j.id) })).filter((x) => x.a);
  if (!joiners.length) return <Empty title="No joiners yet">Check-ins and surveys appear here once someone starts onboarding.</Empty>;
  return (
    <div className="space-y-3">
      <div className="label flex items-center gap-1.5">
        <ClipboardList className="h-4 w-4" aria-hidden /> Survey checkpoints
      </div>
      <div className="grid grid-cols-2 gap-2">
        {rows.map((r) => (
          <Tip key={r.kind} content={<TipBody title={r.short} lines={[`${r.responses} of ${r.eligible} joiners answered (the checkpoint has opened for ${r.eligible})`, r.average !== null ? `Average ${r.average}/5${r.kind === "week1_checkin" ? " (Yes 5 · Partly 3 · Not yet 1)" : ""}` : "No ratings yet", r.lowest ? `Lowest: ${r.lowest.joiner}, ${r.lowest.rating}/5 — “${r.lowest.text}”` : null]} />}>
            <button type="button" className="rounded-[10px] border-[1.5px] border-line p-2.5 text-left">
              <span className="label block">{r.short}</span>
              <span className="num text-[19px] font-semibold">{r.average !== null ? `${r.average}` : "—"}</span>
              <span className="meta">{r.average !== null ? "/5" : ""}</span>
              <span className="meta block">
                {r.responses}/{r.eligible} answered
              </span>
            </button>
          </Tip>
        ))}
      </div>
      {rows.some((r) => r.lowest) && (
        <ul className="space-y-1.5">
          {rows
            .filter((r) => r.lowest)
            .map((r) => (
              <li key={r.kind} className="border-l-[3px] border-line pl-3 text-[14px] leading-5">
                <span className="font-semibold">{r.short}</span> · {r.lowest!.joiner} · {r.lowest!.rating}/5 — <span className="text-fg-2">“{r.lowest!.text}”</span>
              </li>
            ))}
        </ul>
      )}
      {aligned.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="label flex items-center gap-1.5">
            <Scale className="h-4 w-4" aria-hidden /> Expectation check
          </span>
          {aligned.map(({ j, a }) => (
            <span key={j.id} className="inline-flex items-center gap-1.5 text-[14px]">
              {first(j.name)} <AlignmentChip a={a} />
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Small line for the joiner's own view of their expectation answers (no comparison shown to the joiner). */
export function MyExpectations({ snap, me }: { snap: Snapshot; me: Employee }) {
  const exp = latestExpectations(snap.feedback, me.id);
  if (!exp) return null;
  return (
    <details className="panel px-4 py-3">
      <summary className="cursor-pointer font-semibold">
        <Sparkles className="mr-1.5 inline h-4 w-4 text-accent-text" aria-hidden />
        What you said you expect ({exp.basis === "day30" ? "Day-30 survey" : "before you joined"})
      </summary>
      <dl className="mt-2 space-y-2 text-[14px] leading-5">
        {EXPECTATION_QUESTIONS.map((q) => (
          <div key={q.key}>
            <dt className="meta">{q.q}</dt>
            <dd>{String(exp.answers[q.key] ?? "—") || "—"}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

