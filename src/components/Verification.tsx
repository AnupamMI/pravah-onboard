"use client";
// Evidence-based completion in the UI: trust chips, per-task evidence actions, the knowledge-check dialog and the
// "Waiting for your confirmation" queue. Every decision is made on the server by src/lib/verification.ts.
import { BadgeCheck, BookOpen, CheckCircle2, Circle, Clock, MessagesSquare, RotateCcw, ShieldCheck, Timer, XCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import { canUpdateTask, visibleJoiners } from "@/lib/permissions";
import type { GradedQuestion } from "@/lib/quiz";
import { scenarioChip } from "@/lib/scenarios";
import type { Employee, Snapshot, Task } from "@/lib/types";
import { canVerify, checkName, gateHint, integrityLines, isQuiz, materialDocs, needsCounterpart, passMarkPct, questionCount, readingGate, seesFlags, trustDetail, trustOf, verifierOf, VERIFY } from "@/lib/verification";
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
// Tasks seen unverified in this page session: when one becomes Verified, its chip plays a short "pop" once
// (CSS .verified-pop; none with reduced motion). Tasks already verified on first sight never animate.
const seenUnverified = new Set<string>();
const popped = new Set<string>();

export function TrustChip({ task, snap }: { task: Task; snap: Snapshot }) {
  const trust = trustOf(task);
  const verified = trust === "verified";
  if (!verified) seenUnverified.add(task.id);
  const pop = verified && seenUnverified.has(task.id) && !popped.has(task.id);
  useEffect(() => {
    if (pop) popped.add(task.id);
  }, [pop, task.id]);
  if (!trust) return null;
  const detail = trustDetail(task, snap.employees, snap.quiz_attempts);
  return (
    <Tip content={<TipBody title={trust === "verified" ? "Verified" : "Self-reported"} lines={[detail]} />}>
      <span tabIndex={0} className={`chip cursor-help ${trust === "verified" ? "bg-ok-soft" : "bg-neutral-soft"} ${pop ? "verified-pop" : ""}`}>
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
      await post("/api/tasks", { actorId: me.id, taskId: task.id, status, expectedStatus: task.status });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const override = (note: string) =>
    editable ? (
      <div className="space-y-1">
        <StatusControl task={task} options={["not_started", "in_progress", "completed"]} onChange={(s) => post("/api/tasks", { actorId: me.id, taskId: task.id, status: s, expectedStatus: task.status }).then(() => undefined, () => undefined)} />
        <p className="meta">{note}</p>
      </div>
    ) : null;
  const done = task.status === "completed";
  const header = (label: string) => (
    <div className="flex flex-wrap items-center gap-2">
      <ShieldCheck className="h-4 w-4 text-accent-text" aria-hidden />
      <span className="min-w-0 text-[14px] font-semibold">Evidence: {label}</span>
      <InfoButton k="verification" />
      {done && <TrustChip task={task} snap={snap} />}
    </div>
  );
  const error = err && <p className="text-[14px] font-medium text-bad" role="alert">{err}</p>;

  if (isQuiz(task.verify)) {
    const docIds = materialDocs(task, snap.activities, approvedIds(snap));
    const gate = readingGate(task, docIds.map((id) => snap.documents.find((d) => d.id === id)!).filter(Boolean));
    const attempts = snap.quiz_attempts.filter((a) => a.task_id === task.id);
    const last = attempts[0];
    const signals = !isJoiner && seesFlags(me, joiner) ? [...new Set(attempts.flatMap((a) => integrityLines(a)))] : [];
    return (
      <div className="space-y-2.5 rounded-[10px] border-[1.5px] border-line bg-surface p-3">
        {header("knowledge check")}
        <p className="meta -mt-1">
          {questionCount(task.verify)} questions · {VERIFY.QUIZ_TIME_S / 60} min · pass {passMarkPct(task.verify)}%{task.verify === "quiz_ack" ? " + acknowledgement" : ""}
        </p>
        {!done && (
          <div className="flex items-center gap-1 text-[14px] font-semibold">
            Read {gate.done} of {gate.docs.length} document{gate.docs.length > 1 ? "s" : ""}
            <InfoButton k="reading_gate" />
          </div>
        )}
        <ul className="space-y-1.5">
          {gate.docs.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[14px]">
              {d.done || done ? <CheckCircle2 className="h-4 w-4 text-ok" aria-label="read" /> : <Circle className="h-4 w-4 text-fg-3" aria-label="not read yet" />}
              {onOpenDoc && isJoiner ? (
                <button type="button" onClick={() => onOpenDoc(d.id)} className="inline-flex min-h-8 items-center gap-1 font-semibold text-accent-text underline-offset-2 hover:underline">
                  <BookOpen className="h-4 w-4" aria-hidden /> {d.title}
                </button>
              ) : (
                <span>{d.title}</span>
              )}
              {!done && <span className="meta">{d.done ? "read" : `${Math.min(d.seconds, d.need)} / ${d.need} s · ${gateHint(d)}`}</span>}
            </li>
          ))}
        </ul>
        {(task.time_spent_s ?? 0) > 0 && !isJoiner && <p className="meta flex items-center gap-1"><Clock className="h-4 w-4" aria-hidden /> Reading time {minutes(task.time_spent_s)}</p>}
        {attempts.length > 0 && (
          <p className="meta">
            {attempts.length} attempt{attempts.length > 1 ? "s" : ""} · last {last.score}/{last.total} {last.passed ? "passed" : "not passed"}
            {!isJoiner && last.duration_s !== null && ` in ${minutes(last.duration_s)}`}
          </p>
        )}
        {signals.length > 0 && (
          <p className="meta flex flex-wrap items-center gap-1">
            <b className="font-semibold text-fg">Integrity signals:</b> {signals.join(" · ")} <InfoButton k="integrity" />
          </p>
        )}
        {done && task.talk_prompts?.length && !isJoiner ? (
          <p className="meta flex items-center gap-1">
            <MessagesSquare className="h-4 w-4" aria-hidden /> {task.discussed_by ? `Discussed in a 1:1 ${task.discussed_at ? `on ${formatDate(task.discussed_at.slice(0, 10))}` : ""}` : "1:1 questions ready for the manager"}
          </p>
        ) : null}
        {isJoiner && !done && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-primary" disabled={!gate.ready} onClick={() => setQuiz({ taskId: task.id, meId: me.id })}>
              <ShieldCheck className="h-4 w-4" aria-hidden /> {attempts.length ? "Try the knowledge check again" : "Take the knowledge check"}
            </button>
            {!gate.ready && <span className="meta">Unlocks when every document above is read to the end.</span>}
          </div>
        )}
        {!isJoiner && !done && override("Only the joiner can pass the check. Marking it done here counts as self-reported (half weight in health if mandatory).")}
      </div>
    );
  }

  // KRA: the manager (owner) marks it done after the goals conversation; the joiner confirms.
  if (task.verify === "joiner_confirm") {
    const owner = snap.employees.find((e) => e.id === task.owner_id);
    const isOwner = me.id === task.owner_id;
    const ownerName = owner ? first(owner.name) : "Your manager";
    return (
      <div className="space-y-2.5 rounded-[10px] border-[1.5px] border-line bg-surface p-3">
        {header(`marked done by ${owner?.name ?? "the manager"}, confirmed by ${isJoiner ? "you" : first(joiner.name)}`)}
        {task.status === "awaiting_verification" &&
          (isJoiner ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14px]">{ownerName} marked this done. Did you agree your goals?</span>
              <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={() => send("completed")}>
                <BadgeCheck className="h-4 w-4" aria-hidden /> Confirm
              </button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => send("in_progress")}>
                Not yet
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14px]">Waiting for {first(joiner.name)} to confirm.</span>
              {isOwner && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => send("in_progress")}>
                  <RotateCcw className="h-4 w-4" aria-hidden /> Withdraw
                </button>
              )}
            </div>
          ))}
        {!done && task.status !== "awaiting_verification" && isJoiner && <p className="meta">{ownerName} marks this done after your goals conversation; then you confirm it here.</p>}
        {!done && task.status !== "awaiting_verification" && isOwner && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => send("completed")}>
            <CheckCircle2 className="h-4 w-4" aria-hidden /> Mark done — {first(joiner.name)} confirms
          </button>
        )}
        {!done && task.status !== "awaiting_verification" && !isJoiner && !isOwner && override(`Marking it done here is self-reported — ${ownerName} marks it done and ${first(joiner.name)} confirms.`)}
        {done && editable && !isJoiner && override("Reopen if it didn't happen.")}
        {error}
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
              <span className="text-[14px]">{first(joiner.name)} marked this done.</span>
              <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={() => send("completed")}>
                <BadgeCheck className="h-4 w-4" aria-hidden /> {task.verify === "hr_verify" ? "Approve" : "Confirm"}
              </button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => send("in_progress")}>
                Not yet
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14px]">Waiting for {vName} to {task.verify === "hr_verify" ? "approve" : "confirm"}.</span>
              {isJoiner && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => send("in_progress")}>
                  <RotateCcw className="h-4 w-4" aria-hidden /> Withdraw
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
type Started = { attemptId: string; check: string; questions: { id: string; q: string; options: string[]; doc_id: string; kind?: "scenario"; situation?: string; chip?: string }[]; passMarkPct: number; needsAck: boolean; source: "llm" | "bank"; attemptNo: number; timeLimitS: number };
type Result = { score: number; total: number; passed: boolean; passMarkPct: number; missingAck: boolean; durationS: number; fast: boolean; results: GradedQuestion[] };

export function QuizDialog({ task, me, onClose }: { task: Task; me: Employee; onClose: () => void }) {
  const { post, notify } = useData();
  const [quiz, setStarted] = useState<Started | null>(null);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [ack, setAck] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [reflection, setReflection] = useState("");
  const [saved, setSaved] = useState(false);
  const [left, setLeft] = useState<number | null>(null);
  // Integrity signals: counted, sent with the answers, never used to block. No webcam, no keystroke logging.
  const tabSwitches = useRef(0);
  const pastes = useRef(0);
  const deadline = useRef(0);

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
      tabSwitches.current = 0;
      pastes.current = 0;
      deadline.current = Date.now() + q.timeLimitS * 1000;
      setLeft(q.timeLimitS);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const submitting = useRef(false);
  const submit = useCallback(async () => {
    if (!quiz || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setErr(null);
    setLeft(null);
    try {
      const r = await post<Result>("/api/quiz/submit", { actorId: me.id, attemptId: quiz.attemptId, answers, acknowledged: ack, tabSwitches: tabSwitches.current });
      setResult(r);
      // Other tabs get a "Live update"; this tab's own event is filtered out there, so confirm it here.
      if (r.passed) notify("Verified — your manager and HR can see it", "verified");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }, [quiz, post, notify, me.id, ack, answers]);

  // Countdown while answering; at 0 it submits what was answered (unanswered questions count as wrong).
  const answering = !!quiz && !result;
  useEffect(() => {
    if (!answering) return;
    const id = setInterval(() => {
      const s = Math.max(0, Math.round((deadline.current - Date.now()) / 1000));
      setLeft(s);
      if (s === 0) {
        clearInterval(id);
        submit();
      }
    }, 500);
    const onVis = () => document.visibilityState === "hidden" && (tabSwitches.current += 1);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [answering, submit]);
  const reflect = async () => {
    if (!quiz || !reflection.trim()) return;
    setBusy(true);
    try {
      await post("/api/quiz/reflect", { actorId: me.id, attemptId: quiz.attemptId, text: reflection, pastes: pastes.current });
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
          <p className="rounded-[10px] border-[1.5px] border-line bg-accent-soft px-3 py-2 font-semibold">Take your time with the document — the check is short.</p>
          <p>
            {questionCount(task.verify)} multiple-choice questions, {VERIFY.QUIZ_TIME_S / 60} minutes in total: {VERIFY.RECALL_WITH_SCENARIOS} on the linked documents and 2 short workplace scenarios that test what you would do (when HR has approved scenarios for this topic). Pass mark {passMarkPct(task.verify)}%
            {task.verify === "quiz_ack" ? ", plus a short acknowledgement" : ""}. Retry as often as you like — each try gets fresh questions in a new order, and different scenarios.
          </p>
          <p className="meta">Passing completes “{task.title}” as Verified. Your answers are checked on the server.</p>
          <button type="button" className="btn-primary" disabled={busy} onClick={start}>
            {busy ? "Preparing questions from the documents…" : "Start"}
          </button>
        </div>
      )}

      {quiz && !result && (
        <div className="space-y-5">
          <div className={`sticky -top-6 z-10 -mx-6 flex items-center justify-between gap-3 border-y-[1.5px] border-line px-6 py-2 ${left !== null && left <= 20 ? "bg-warn-soft" : "bg-raised"}`} role="timer" aria-live={left !== null && left <= 10 ? "assertive" : "off"}>
            <span className="flex items-center gap-1.5 font-semibold">
              <Timer className="h-4 w-4" aria-hidden /> {left === null ? "—" : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`} left
            </span>
            <span className="meta num">{answers.filter((a) => a !== null).length} / {quiz.questions.length} answered</span>
          </div>
          <p className="meta">
            Attempt {quiz.attemptNo} · pass {Math.ceil((quiz.passMarkPct * quiz.questions.length) / 100)} of {quiz.questions.length} · {Math.round(quiz.timeLimitS / 60)} min. Questions come from your documents
            {quiz.questions.some((q) => q.kind === "scenario") ? "; scenarios are from a bank HR reviews." : "."}
            {quiz.source === "bank" ? " (AI offline: pre-written questions.)" : ""}
          </p>
          <ol className="space-y-4">
            {quiz.questions.map((q, i) => (
              <li key={q.id}>
                <fieldset>
                  {q.kind === "scenario" && (
                    <div className="mb-2 space-y-1.5">
                      <span className="chip !whitespace-normal">{q.chip}</span>
                      <p className="rounded-[8px] border-[1.5px] border-line bg-surface-2 px-3 py-2">{q.situation}</p>
                    </div>
                  )}
                  <legend className="mb-2 font-semibold">
                    {i + 1}. {q.q}
                  </legend>
                  <div className="space-y-1.5">
                    {q.options.map((o, oi) => (
                      <label key={oi} className={`flex min-h-10 cursor-pointer items-start gap-2 rounded-[8px] border-[1.5px] px-3 py-2 ${answers[i] === oi ? "border-edge bg-accent-soft" : "border-line bg-raised hover:bg-surface-2"}`}>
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
                {r.kind === "scenario" && (
                  <p className="meta mt-1">
                    <span className="chip mr-1.5 !whitespace-normal">{scenarioChip(r.review)}</span>
                    {r.situation}
                  </p>
                )}
                {!r.correct && (
                  <p className="meta mt-1">
                    Your answer: {r.chosen === null ? "—" : r.options[r.chosen]}
                    {r.chosen !== null && r.whys?.[r.chosen] ? ` — ${r.whys[r.chosen]}` : ""}
                  </p>
                )}
                <p className="mt-1 text-[14px]">
                  <b className="font-semibold">Answer:</b> {r.options[r.answer]}
                </p>
                <p className="meta mt-1">
                  {r.explanation} <span className="block">Source: {r.source.title} › {r.kind === "scenario" ? "Scenario (based on this document)" : r.source.section}</span>
                </p>
              </li>
            ))}
          </ol>
          {result.passed && (
            <div className="space-y-2 rounded-[10px] border-[1.5px] border-line p-3">
              <label className="block">
                <span className="label">Optional: one thing you&apos;ll do differently</span>
                <input className="input mt-1" maxLength={200} value={reflection} disabled={saved} onPaste={() => (pastes.current += 1)} onChange={(e) => setReflection(e.target.value)} placeholder="e.g. Share files with named access only" />
              </label>
              <p className="meta">Read by the Analyst agent to spot themes for HR. It never affects pass or fail.</p>
              {saved ? <p className="text-[14px] font-semibold text-ok">Saved — thank you.</p> : <button type="button" className="btn btn-sm" disabled={busy || !reflection.trim()} onClick={reflect}>Save reflection</button>}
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
      {err && <p className="mt-3 text-[14px] font-medium text-bad" role="alert">{err}</p>}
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
      await post("/api/tasks", { actorId: me.id, taskId: t.id, status, expectedStatus: t.status });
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
      {err && <p className="mt-2 text-[14px] font-medium text-bad" role="alert">{err}</p>}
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
      tabs: attempts.reduce((n, a) => n + (a.signals?.tab_switches ?? 0), 0),
      pastes: attempts.reduce((n, a) => n + (a.signals?.pastes ?? 0), 0),
    };
  });
  return (
    <Section title="Evidence & knowledge checks" subtitle="How much completed work is verified, and anything worth a second look" icon={ShieldCheck} info="verification" className={className}>
      {rows.length === 0 ? (
        <Empty title="No joiners yet">Knowledge-check results appear here once someone starts onboarding.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[30rem] text-left text-[14px]">
            <thead>
              <tr className="border-b-2 border-edge">
                <th className="py-2 pr-2 font-semibold">Joiner</th>
                <th className="py-2 pr-2 text-right font-semibold">Verified</th>
                <th className="py-2 pr-2 text-right font-semibold">Self-reported</th>
                <th className="py-2 pr-2 text-right font-semibold">To verify</th>
                <th className="py-2 pr-2 text-right font-semibold">Checks passed / failed</th>
                <th className="py-2 font-semibold">Signals <InfoButton k="integrity" /></th>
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
                  <td className="py-2">
                    {r.fast || r.tabs || r.pastes ? (
                      <span className="flex flex-wrap gap-1">
                        {r.fast > 0 && <span className="chip bg-warn-soft">Passed fast ×{r.fast}</span>}
                        {r.tabs > 0 && <span className="chip bg-neutral-soft">Left tab ×{r.tabs}</span>}
                        {r.pastes > 0 && <span className="chip bg-neutral-soft">Pasted ×{r.pastes}</span>}
                      </span>
                    ) : (
                      <span className="meta">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

// ------------------------------------------------------------------ manager: 1:1 prompts
/** "Ask in your next 1:1": after a joiner passes a knowledge check, three questions for the manager. "Discussed"
 * adds a verification signal (never required). Newest first; discussed ones collapse to a single line. */
export function OneOnOnePrompts({ me, joiner, tasks }: { me: Employee; joiner: Employee; tasks: Task[] }) {
  const { post } = useData();
  const [busy, setBusy] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const withPrompts = tasks.filter((t) => t.status === "completed" && t.talk_prompts?.length).sort((a, b) => String(b.completed_at).localeCompare(String(a.completed_at)));
  if (!withPrompts.length) return <p className="mt-2 truncate text-[13px] leading-[18px] text-fg-2">1:1 prompts appear after {joiner.name.split(" ")[0]} passes a check.</p>;
  const open = withPrompts.filter((t) => !t.discussed_by);
  const shown = all ? withPrompts : (open.length ? open : withPrompts).slice(0, 1);
  const toggle = async (t: Task) => {
    setBusy(t.id);
    try {
      await post("/api/tasks/discussed", { actorId: me.id, taskId: t.id, discussed: !t.discussed_by });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="mt-3 rounded-[10px] border-[1.5px] border-line bg-surface p-3">
      <div className="mb-2">
        <div className="flex items-center gap-1.5">
          <MessagesSquare className="h-4 w-4 shrink-0 text-accent-text" aria-hidden />
          <span className="font-semibold">Ask in your next 1:1</span>
          <InfoButton k="one_on_one" />
        </div>
        <div className="meta">{open.length ? `${open.length} knowledge check${open.length === 1 ? "" : "s"} to talk through` : "All discussed"}</div>
      </div>
      <ul className="space-y-3">
        {shown.map((t) => (
          <li key={t.id}>
            <div className="meta">
              {first(joiner.name)} passed the {checkName(t.title)} · {t.talk_source === "llm" ? "questions by the AI from the document" : "template questions (AI offline)"}
            </div>
            {!t.discussed_by && (
              <ol className="mt-1 list-decimal space-y-1 pl-5 text-[14px]">
                {t.talk_prompts!.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ol>
            )}
            <button type="button" className={`btn btn-sm mt-2 ${t.discussed_by ? "bg-ok-soft" : ""}`} aria-pressed={!!t.discussed_by} disabled={busy === t.id} onClick={() => toggle(t)}>
              {t.discussed_by ? <><CheckCircle2 className="h-4 w-4 text-ok" aria-hidden /> Discussed{t.discussed_at ? ` · ${formatDate(t.discussed_at.slice(0, 10))}` : ""}</> : busy === t.id ? "Saving…" : "Mark as discussed"}
            </button>
          </li>
        ))}
      </ul>
      {withPrompts.length > 1 && (
        <button type="button" className="btn btn-sm mt-3" onClick={() => setAll((a) => !a)} aria-expanded={all}>
          {all ? "Show fewer" : `All knowledge checks (${withPrompts.length})`}
        </button>
      )}
    </div>
  );
}
