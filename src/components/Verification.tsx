"use client";
// Evidence-based completion in the UI: trust chips, per-task evidence actions, the knowledge-check dialog and the
// "Waiting for your confirmation" queue. Every decision is made on the server by src/lib/verification.ts.
import { BadgeCheck, BookOpen, CheckCircle2, Circle, Clock, RotateCcw, ShieldCheck, XCircle } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import { canUpdateTask, visibleJoiners } from "@/lib/permissions";
import type { GradedQuestion } from "@/lib/quiz";
import type { Employee, Snapshot, Task } from "@/lib/types";
import { canVerify, checkName, isQuiz, materialDocs, materialOpened, needsCounterpart, passMarkPct, questionCount, seesFlags, trustDetail, trustOf, verifierOf, VERIFY } from "@/lib/verification";
import { InfoButton, Tip, TipBody } from "./Tip";
import { Avatar, Empty, Modal, Section, StatusControl } from "./ui";

const first = (name: string) => name.split(" ")[0];

// The knowledge-check dialog lives at page level (QuizHost in AppShell), not inside the task row: passing the check
// can move the task out of the list it was opened from, and the result screen must stay open.
let openQuizFor: { taskId: string; meId: string } | null = null;
const listeners = new Set<() => void>();
function setQuiz(v: typeof openQuizFor) {
  openQuizFor = v;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function QuizHost({ snap }: { snap: Snapshot }) {
  const cur = useSyncExternalStore(subscribe, () => openQuizFor, () => null);
  if (!cur) return null;
  const task = snap.tasks.find((t) => t.id === cur.taskId);
  const me = snap.employees.find((e) => e.id === cur.meId);
  if (!task || !me) return null;
  return <QuizDialog key={cur.taskId} task={task} me={me} onClose={() => setQuiz(null)} />;
}
const approvedIds = (snap: Snapshot) => new Set(snap.documents.filter((d) => d.approved !== false).map((d) => d.id));

/** "Verified" / "Self-reported" on a completed task; the tooltip says what the evidence was. */
export function TrustChip({ task, snap }: { task: Task; snap: Snapshot }) {
  const trust = trustOf(task);
  if (!trust) return null;
  const detail = trustDetail(task, snap.employees, snap.quiz_attempts);
  return (
    <Tip content={<TipBody title={trust === "verified" ? "Verified" : "Self-reported"} lines={[detail]} />}>
      <span tabIndex={0} className={`chip cursor-help ${trust === "verified" ? "bg-ok-soft" : "bg-neutral-soft"}`}>
        {trust === "verified" ? <BadgeCheck className="h-3 w-3 text-ok" strokeWidth={2.5} aria-hidden /> : null}
        {trust === "verified" ? "Verified" : "Self-reported"}
      </span>
    </Tip>
  );
}

function minutes(s: number) {
  return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`;
}

/** The evidence block inside an expanded task row: what proves it's done, and the next action for this person. */
export function TaskEvidence({ task, snap, me, onOpenDoc }: { task: Task; snap: Snapshot; me: Employee; onOpenDoc?: (id: string) => void }) {
  const { post } = useData();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const joiner = snap.employees.find((e) => e.id === task.employee_id)!;
  const isJoiner = me.id === joiner.id;
  const editable = canUpdateTask(me, task, joiner);
  const send = async (status: Task["status"]) => {
    setBusy(true);
    setErr(null);
    try {
      await post("/api/tasks", { actorId: me.id, taskId: task.id, status });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const override = (note: string) =>
    editable ? (
      <div className="space-y-1">
        <StatusControl task={task} options={["not_started", "in_progress", "completed"]} onChange={(s) => post("/api/tasks", { actorId: me.id, taskId: task.id, status: s })} />
        <p className="meta">{note}</p>
      </div>
    ) : null;
  const done = task.status === "completed";
  const header = (label: string) => (
    <div className="flex flex-wrap items-center gap-2">
      <ShieldCheck className="h-4 w-4 text-accent-text" aria-hidden />
      <span className="text-[13px] font-semibold">Evidence: {label}</span>
      <InfoButton k="verification" />
      {done && <TrustChip task={task} snap={snap} />}
    </div>
  );
  const error = err && <p className="text-[13px] font-medium text-bad" role="alert">{err}</p>;

  if (isQuiz(task.verify)) {
    const docs = materialDocs(task, snap.activities, approvedIds(snap));
    const opened = materialOpened(task, docs);
    const attempts = snap.quiz_attempts.filter((a) => a.task_id === task.id);
    const last = attempts[0];
    return (
      <div className="space-y-2.5 rounded-[10px] border-[1.5px] border-line bg-surface p-3">
        {header(`knowledge check · ${questionCount(task.verify)} questions · pass ${passMarkPct(task.verify)}%${task.verify === "quiz_ack" ? " + acknowledgement" : ""}`)}
        <ul className="space-y-1">
          {docs.map((id) => {
            const d = snap.documents.find((x) => x.id === id);
            const seen = (task.opened_docs ?? []).includes(id);
            return (
              <li key={id} className="flex items-center gap-2 text-[13px]">
                {seen ? <CheckCircle2 className="h-4 w-4 text-ok" aria-label="opened" /> : <Circle className="h-4 w-4 text-fg-3" aria-label="not opened" />}
                {onOpenDoc && isJoiner ? (
                  <button type="button" onClick={() => onOpenDoc(id)} className="inline-flex items-center gap-1 font-semibold text-accent-text underline-offset-2 hover:underline">
                    <BookOpen className="h-3.5 w-3.5" aria-hidden /> {d?.title ?? id}
                  </button>
                ) : (
                  <span>{d?.title ?? id}</span>
                )}
                <span className="meta">{seen ? "opened" : "not opened yet"}</span>
              </li>
            );
          })}
        </ul>
        {(task.time_spent_s ?? 0) > 0 && !isJoiner && <p className="meta flex items-center gap-1"><Clock className="h-3.5 w-3.5" aria-hidden /> Reading time {minutes(task.time_spent_s)}</p>}
        {attempts.length > 0 && (
          <p className="meta">
            {attempts.length} attempt{attempts.length > 1 ? "s" : ""} · last {last.score}/{last.total} {last.passed ? "passed" : "not passed"}
            {!isJoiner && last.duration_s !== null && ` in ${minutes(last.duration_s)}`}
            {!isJoiner && seesFlags(me, joiner) && attempts.some((a) => a.passed && a.duration_s !== null && a.duration_s < VERIFY.FAST_PASS_SECONDS) && <b className="font-semibold text-warn"> · passed unusually fast</b>}
          </p>
        )}
        {isJoiner && !done && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-primary" disabled={!opened} onClick={() => setQuiz({ taskId: task.id, meId: me.id })}>
              <ShieldCheck className="h-4 w-4" aria-hidden /> {attempts.length ? "Try the knowledge check again" : "Take the knowledge check"}
            </button>
            {!opened && <span className="meta">Open {docs.length > 1 ? "each document" : "the document"} above to unlock it.</span>}
          </div>
        )}
        {!isJoiner && !done && override("Only the joiner can pass the check. Marking it done here counts as self-reported (half weight in health if mandatory).")}
      </div>
    );
  }

  if (needsCounterpart(task.verify)) {
    const v = verifierOf(task, snap.employees);
    const mine = canVerify(me, task);
    const vName = v.id === me.id ? "you" : first(v.name);
    return (
      <div className="space-y-2.5 rounded-[10px] border-[1.5px] border-line bg-surface p-3">
        {header(task.verify === "hr_verify" ? `approved by HR (${v.name})` : `confirmed by ${v.name} (${task.owner_role})`)}
        {task.status === "awaiting_verification" &&
          (mine ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px]">{first(joiner.name)} marked this done.</span>
              <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={() => send("completed")}>
                <BadgeCheck className="h-4 w-4" aria-hidden /> {task.verify === "hr_verify" ? "Approve" : "Confirm"}
              </button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => send("in_progress")}>
                Not yet
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px]">Waiting for {vName} to {task.verify === "hr_verify" ? "approve" : "confirm"}.</span>
              {isJoiner && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => send("in_progress")}>
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Withdraw
                </button>
              )}
            </div>
          ))}
        {!done && task.status !== "awaiting_verification" && isJoiner && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => send("completed")}>
            <CheckCircle2 className="h-4 w-4" aria-hidden /> Mark done — {vName} {task.verify === "hr_verify" ? "approves" : "confirms"}
          </button>
        )}
        {!done && task.status !== "awaiting_verification" && !isJoiner && (mine ? override(`Marking it completed confirms it (Verified).`) : override(`Marking it done here is self-reported — ${vName} is the one who confirms.`))}
        {done && editable && !isJoiner && override("Reopen if it didn't happen.")}
        {error}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {done && (
        <div className="flex items-center gap-2">
          <TrustChip task={task} snap={snap} />
          <InfoButton k="verification" />
        </div>
      )}
      {editable ? override("No evidence step for this activity: marking it done is self-reported.") : null}
    </div>
  );
}

// ------------------------------------------------------------------ knowledge-check dialog
type Started = { attemptId: string; check: string; questions: { id: string; q: string; options: string[]; doc_id: string }[]; passMarkPct: number; needsAck: boolean; source: "llm" | "bank"; attemptNo: number };
type Result = { score: number; total: number; passed: boolean; passMarkPct: number; missingAck: boolean; durationS: number; fast: boolean; results: GradedQuestion[] };

export function QuizDialog({ task, me, onClose }: { task: Task; me: Employee; onClose: () => void }) {
  const { post } = useData();
  const [quiz, setStarted] = useState<Started | null>(null);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [ack, setAck] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [reflection, setReflection] = useState("");
  const [saved, setSaved] = useState(false);

  const start = async () => {
    setBusy(true);
    setErr(null);
    try {
      const q = await post<Started>("/api/quiz/start", { actorId: me.id, taskId: task.id });
      setStarted(q);
      setAnswers(q.questions.map(() => null));
      setAck(false);
      setResult(null);
      setSaved(false);
      setReflection("");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const submit = async () => {
    if (!quiz) return;
    setBusy(true);
    setErr(null);
    try {
      setResult(await post<Result>("/api/quiz/submit", { actorId: me.id, attemptId: quiz.attemptId, answers, acknowledged: ack }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const reflect = async () => {
    if (!quiz || !reflection.trim()) return;
    setBusy(true);
    try {
      await post("/api/quiz/reflect", { actorId: me.id, attemptId: quiz.attemptId, text: reflection });
      setSaved(true);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const title = quiz?.check ?? checkName(task.title);
  return (
    <Modal title={title} onClose={onClose}>
      {!quiz && (
        <div className="space-y-3">
          <p>
            {questionCount(task.verify)} multiple-choice questions written only from the linked documents. Pass mark {passMarkPct(task.verify)}%
            {task.verify === "quiz_ack" ? ", plus a short acknowledgement" : ""}. Retry as often as you like — each try gets fresh questions.
          </p>
          <p className="meta">Passing completes “{task.title}” as Verified. Your answers are checked on the server.</p>
          <button type="button" className="btn-primary" disabled={busy} onClick={start}>
            {busy ? "Preparing questions from the documents…" : "Start"}
          </button>
        </div>
      )}

      {quiz && !result && (
        <div className="space-y-5">
          <p className="meta">
            Attempt {quiz.attemptNo} · pass {quiz.passMarkPct}% · {quiz.source === "llm" ? "questions written by the AI from the documents, each checked against a quote" : "questions from the pre-written bank (AI offline)"}
          </p>
          <ol className="space-y-4">
            {quiz.questions.map((q, i) => (
              <li key={q.id}>
                <fieldset>
                  <legend className="mb-2 font-semibold">
                    {i + 1}. {q.q}
                  </legend>
                  <div className="space-y-1.5">
                    {q.options.map((o, oi) => (
                      <label key={oi} className={`flex cursor-pointer items-start gap-2 rounded-[8px] border-[1.5px] px-3 py-2 ${answers[i] === oi ? "border-edge bg-accent-soft" : "border-line bg-raised hover:bg-surface-2"}`}>
                        <input type="radio" name={q.id} className="mt-1" checked={answers[i] === oi} onChange={() => setAnswers((a) => a.map((x, xi) => (xi === i ? oi : x)))} />
                        <span>{o}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              </li>
            ))}
          </ol>
          {quiz.needsAck && (
            <label className="flex items-start gap-2 rounded-[8px] border-2 border-edge bg-warn-soft px-3 py-2">
              <input type="checkbox" className="mt-1" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              <span>I have read these policies, I understand them and I will follow them.</span>
            </label>
          )}
          <button type="button" className="btn-primary" disabled={busy || answers.some((a) => a === null)} onClick={submit}>
            {busy ? "Checking…" : "Submit answers"}
          </button>
        </div>
      )}

      {quiz && result && (
        <div className="space-y-4">
          <div className={`rounded-[10px] border-2 border-edge p-4 ${result.passed ? "bg-ok-soft" : "bg-bad-soft"}`}>
            <div className="flex items-center gap-2 font-display text-xl font-bold">
              {result.passed ? <BadgeCheck className="h-6 w-6 text-ok" aria-hidden /> : <XCircle className="h-6 w-6 text-bad" aria-hidden />}
              {result.score}/{result.total} — {result.passed ? "Passed · Verified" : "Not passed yet"}
            </div>
            <p className="mt-1">
              {result.passed
                ? `“${task.title}” is complete. Your manager and HR now see it as Verified.`
                : result.missingAck
                  ? "Your score is enough — tick the acknowledgement to pass. Try again with new questions."
                  : `You need ${result.passMarkPct}%. Read the explanations below, then try again with new questions.`}
            </p>
          </div>
          <ol className="space-y-3">
            {result.results.map((r, i) => (
              <li key={r.id} className="rounded-[10px] border-[1.5px] border-line p-3">
                <div className="flex gap-2 font-semibold">
                  {r.correct ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" aria-label="correct" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-bad" aria-label="wrong" />}
                  <span>
                    {i + 1}. {r.q}
                  </span>
                </div>
                {!r.correct && <p className="meta mt-1">Your answer: {r.chosen === null ? "—" : r.options[r.chosen]}</p>}
                <p className="mt-1 text-[13px]">
                  <b className="font-semibold">Answer:</b> {r.options[r.answer]}
                </p>
                <p className="meta mt-1">
                  {r.explanation} <span className="block">Source: {r.source.title} › {r.source.section}</span>
                </p>
              </li>
            ))}
          </ol>
          {result.passed && (
            <div className="space-y-2 rounded-[10px] border-[1.5px] border-line p-3">
              <label className="block">
                <span className="label">Optional: one thing you&apos;ll do differently</span>
                <input className="input mt-1" maxLength={200} value={reflection} disabled={saved} onChange={(e) => setReflection(e.target.value)} placeholder="e.g. Share files with named access only" />
              </label>
              <p className="meta">Read by the Insight agent to spot themes for HR. It never affects pass or fail.</p>
              {saved ? <p className="text-[13px] font-semibold text-ok">Saved — thank you.</p> : <button type="button" className="btn btn-sm" disabled={busy || !reflection.trim()} onClick={reflect}>Save reflection</button>}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {!result.passed && (
              <button type="button" className="btn-primary" disabled={busy} onClick={start}>
                <RotateCcw className="h-4 w-4" aria-hidden /> {busy ? "Preparing…" : "Try again with new questions"}
              </button>
            )}
            <button type="button" className="btn" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      )}
      {err && <p className="mt-3 text-[13px] font-medium text-bad" role="alert">{err}</p>}
    </Modal>
  );
}

// ------------------------------------------------------------------ confirmation queue
/** Tasks a joiner marked done that this person confirms (buddy / manager meetings) or approves (HR: documents). */
export function VerifyQueue({ snap, me, className }: { snap: Snapshot; me: Employee; className?: string }) {
  const { post } = useData();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const joiners = new Set(visibleJoiners(me, snap.employees).map((j) => j.id));
  const waiting = snap.tasks.filter((t) => t.status === "awaiting_verification" && joiners.has(t.employee_id) && canVerify(me, t));
  const decide = async (t: Task, status: "completed" | "in_progress") => {
    setBusy(t.id + status);
    setErr(null);
    try {
      await post("/api/tasks", { actorId: me.id, taskId: t.id, status });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Section title="Waiting for your confirmation" subtitle={me.role === "hr" ? "Joiners marked these done — approve them so they count as Verified" : "Your joiners marked these done — confirm what really happened"} icon={BadgeCheck} info="verification" className={className}>
      {waiting.length === 0 ? (
        <Empty title="Nothing to confirm">When a joiner marks a meeting or document done, it shows here for you to confirm.</Empty>
      ) : (
        <ul className="overflow-hidden rounded-[10px] border-2 border-edge bg-surface">
          {waiting.map((t) => {
            const j = snap.employees.find((e) => e.id === t.employee_id)!;
            return (
              <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t-[1.5px] border-line px-3 py-2.5 first:border-t-0">
                <Avatar person={j} size={28} />
                <span className="min-w-[10rem] flex-1">
                  <span className="block font-semibold">{t.title}</span>
                  <span className="meta">
                    {first(j.name)} marked it done · was due {formatDate(t.due_date)}
                  </span>
                </span>
                <button type="button" className="btn-primary btn-sm" disabled={busy !== null} onClick={() => decide(t, "completed")}>
                  <BadgeCheck className="h-4 w-4" aria-hidden /> {busy === t.id + "completed" ? "…" : t.verify === "hr_verify" ? "Approve" : "Confirm"}
                </button>
                <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => decide(t, "in_progress")}>
                  {busy === t.id + "in_progress" ? "…" : "Not yet"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {err && <p className="mt-2 text-[13px] font-medium text-bad" role="alert">{err}</p>}
    </Section>
  );
}

// ------------------------------------------------------------------ HR: evidence overview
/** Per joiner: how much of their completed work is evidenced, what's waiting, and knowledge-check flags. */
export function EvidenceOverview({ snap, joiners, className }: { snap: Snapshot; joiners: Employee[]; className?: string }) {
  const rows = joiners.map((j) => {
    const tasks = snap.tasks.filter((t) => t.employee_id === j.id);
    const done = tasks.filter((t) => t.status === "completed");
    const attempts = snap.quiz_attempts.filter((a) => a.employee_id === j.id);
    return {
      j,
      verified: done.filter((t) => t.verified_by).length,
      self: done.filter((t) => !t.verified_by).length,
      waiting: tasks.filter((t) => t.status === "awaiting_verification").length,
      passed: attempts.filter((a) => a.passed).length,
      failed: attempts.filter((a) => !a.passed).length,
      fast: attempts.filter((a) => a.passed && a.duration_s !== null && a.duration_s < VERIFY.FAST_PASS_SECONDS).length,
    };
  });
  return (
    <Section title="Evidence & knowledge checks" subtitle="How much completed work is verified, and anything worth a second look" icon={ShieldCheck} info="verification" className={className}>
      {rows.length === 0 ? (
        <Empty title="No joiners yet" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[30rem] text-left text-[13px]">
            <thead>
              <tr className="border-b-2 border-edge">
                <th className="py-2 pr-2 font-semibold">Joiner</th>
                <th className="py-2 pr-2 text-right font-semibold">Verified</th>
                <th className="py-2 pr-2 text-right font-semibold">Self-reported</th>
                <th className="py-2 pr-2 text-right font-semibold">To verify</th>
                <th className="py-2 pr-2 text-right font-semibold">Checks passed / failed</th>
                <th className="py-2 font-semibold">Flags</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.j.id} className="border-b border-line">
                  <td className="py-2 pr-2 font-semibold">{r.j.name}</td>
                  <td className="num py-2 pr-2 text-right">{r.verified}</td>
                  <td className="num py-2 pr-2 text-right">{r.self}</td>
                  <td className="num py-2 pr-2 text-right">{r.waiting || "—"}</td>
                  <td className="num py-2 pr-2 text-right">
                    {r.passed} / {r.failed}
                  </td>
                  <td className="py-2">{r.fast ? <span className="chip bg-warn-soft">Passed fast ×{r.fast}</span> : <span className="meta">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
