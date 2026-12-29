"use client";
// Exit flow UI: HR / the manager record "Not joining" or "Leaving" (and undo it); HR's early-exits panel (with the
// anonymity threshold); the leaver's own view: banner, exit checklist, countdown, anonymous exit survey, read-only history.
import { MyLetters } from "./Letters";
import { CalendarClock, DoorOpen, Loader2, LogOut, RotateCcw, ShieldCheck, UserPlus } from "lucide-react";
import { useMemo, useState } from "react";
import { useData } from "@/lib/client/data";
import { addDays, formatDate } from "@/lib/dates";
import {
  CLOSED_LABEL,
  earlyExits,
  EXIT,
  EXIT_HELPED,
  EXIT_KIND_LABEL,
  EXIT_REASON_LABEL,
  EXIT_REASONS,
  EXIT_STATE_LABEL,
  EXIT_SURVEY_INTRO,
  EXIT_SURVEY_QUESTIONS,
  EXIT_SURVEY_TASK,
  exitChecklist,
  exitOf,
  exitState,
  NOT_ENOUGH,
  type ExitHelped,
} from "@/lib/exits";
import { journeyDay } from "@/lib/dates";
import type { Employee, ExitKind, ExitReason, ExitRecord, Snapshot, Task } from "@/lib/types";
import { joinerSummary } from "@/lib/views";
import { HoldButton } from "./Motion";
import { TaskList } from "./TaskList";
import { Empty, Metric, MetricStrip, PageHeader, PersonRow, Section } from "./ui";

const field = "block space-y-1";
const first = (e: Pick<Employee, "name">) => e.name.split(" ")[0];

export function ExitChip({ exit, today }: { exit: ExitRecord; today: string }) {
  const st = exitState(exit, today);
  return <span className={`chip normal-case tracking-normal ${st === "leaving" ? "bg-warn-soft" : "bg-neutral-soft"}`}>{EXIT_STATE_LABEL[st]}</span>;
}

// ------------------------------------------------------------------ HR / manager: record and undo

export function ExitDesk({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post } = useData();
  const mine = useMemo(() => snap.employees.filter((e) => e.role === "joiner" && (me.role === "hr" || e.manager_id === me.id)), [snap.employees, me]);
  const active = mine.filter((j) => !exitOf(snap, j.id) && j.joining_date);
  const exits = mine.map((j) => ({ j, x: exitOf(snap, j.id) })).filter((r): r is { j: Employee; x: ExitRecord } => !!r.x);
  const [who, setWho] = useState("");
  const joiner = active.find((j) => j.id === who) ?? null;
  const kind: ExitKind | null = joiner ? (journeyDay(joiner.joining_date!, snap.today) >= 1 ? "leaving" : "not_joining") : null;
  const [reason, setReason] = useState<ExitReason>("offer_elsewhere");
  const [note, setNote] = useState("");
  const [lastDay, setLastDay] = useState(() => addDays(snap.today, 14));
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string | null>>({});

  const run = async (key: string, url: string, body: Record<string, unknown>, ok: string) => {
    setBusy(key);
    setErr(null);
    setDone(null);
    try {
      await post(url, body);
      setDone(ok);
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    } finally {
      setBusy(null);
    }
  };
  const submit = async () => {
    if (!joiner || !kind) return;
    const ok = await run("raise", "/api/exits", { action: "raise", actorId: me.id, employeeId: joiner.id, kind, reason, note: note.trim() || null, lastDay: kind === "leaving" ? lastDay : null }, `${first(joiner)} is marked “${EXIT_KIND_LABEL[kind]}”. The follow-ups (simulated) are in the approval queue.`);
    if (ok) {
      setWho("");
      setNote("");
    }
  };
  const showNote = async (id: string) => {
    try {
      const r = await post<{ note: string | null }>("/api/exits/note", { actorId: me.id, employeeId: id });
      setNotes((n) => ({ ...n, [id]: r.note }));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const demoName = "Tanvi Joshi";
  const addDemo = () => {
    const mgr = snap.employees.find((e) => e.role === "manager" && e.department === "Product") ?? snap.employees.find((e) => e.role === "manager");
    const buddy = snap.employees.find((e) => e.role === "buddy" && e.department === mgr?.department);
    if (!mgr) return;
    run("demo", "/api/joiners", { actorId: me.id, name: demoName, department: mgr.department, designation: "Associate Product Manager", managerId: mgr.id, buddyId: buddy?.id ?? null, joiningDate: snap.today, startedDaysAgo: 20 }, `${demoName} added (demo, started 20 days ago). Pick Tanvi above to try “Leaving”.`);
  };

  return (
    <Section title="Leaving or not joining" subtitle={me.role === "hr" ? "Record an early exit — the plan switches, and the follow-ups go to the approval queue" : "Record that one of your joiners is leaving or won't join"} icon={DoorOpen} info="exits" id="exits">
      {/* Marking someone as leaving is hard to take back: only the hold-to-confirm button submits (Enter in a field doesn't). */}
      <form onSubmit={(e) => e.preventDefault()} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={field}>
          <span className="label">Joiner</span>
          <select className="select w-full" value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Choose a joiner…</option>
            {active.map((j) => (
              <option key={j.id} value={j.id}>
                {j.name} · {journeyDay(j.joining_date!, snap.today) >= 1 ? `Day ${journeyDay(j.joining_date!, snap.today)}` : "pre-joining"}
              </option>
            ))}
          </select>
        </label>
        <label className={field}>
          <span className="label">Reason</span>
          <select className="select w-full" value={reason} onChange={(e) => setReason(e.target.value as ExitReason)}>
            {EXIT_REASONS.map((r) => (
              <option key={r} value={r}>{EXIT_REASON_LABEL[r]}</option>
            ))}
          </select>
        </label>
        {kind === "leaving" && (
          <label className={field}>
            <span className="label">Last working day</span>
            <input type="date" className="input" value={lastDay} min={snap.today} max={addDays(snap.today, EXIT.MAX_NOTICE_DAYS)} onChange={(e) => setLastDay(e.target.value)} required />
          </label>
        )}
        <label className={`${field} ${kind === "leaving" ? "" : "sm:col-span-2"}`}>
          <span className="label">Note (optional · HR and the manager only)</span>
          <input className="input" value={note} maxLength={EXIT.NOTE_MAX} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Accepted a counter-offer" />
        </label>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
          <HoldButton onConfirm={() => void submit()} disabled={!joiner || (!!busy && busy !== "raise")} busy={busy === "raise"} failed={!!err} icon={<LogOut className="h-4 w-4" aria-hidden />}>
            {kind ? `Mark “${EXIT_KIND_LABEL[kind]}”` : "Mark leaving / not joining"}
          </HoldButton>
          {joiner && kind && (
            <span className="meta">
              {kind === "leaving" ? "Open onboarding tasks close as “Not needed — leaving”; exit tasks are added." : "Pre-joining tasks close as “Not needed — not joining”."} Nothing is sent without approval.
            </span>
          )}
        </div>
      </form>
      {err && <p className="mt-3 text-[14px] font-semibold text-bad" role="alert">{err}</p>}
      {done && <p className="mt-3 text-[14px] font-semibold" role="status">{done}</p>}

      <div className="mt-5 border-t-[1.5px] border-line pt-4">
        <div className="label mb-2">Recorded exits</div>
        {exits.length === 0 ? (
          <p className="meta">No one is leaving or not joining.</p>
        ) : (
          <ul className="space-y-2">
            {exits.map(({ j, x }) => {
              const st = exitState(x, snap.today);
              return (
                <li key={j.id} className="flex flex-wrap items-center gap-2 rounded-[10px] border-2 border-edge bg-surface px-3 py-2 text-[14px]">
                  <span className="font-semibold">{j.name}</span>
                  <ExitChip exit={x} today={snap.today} />
                  <span className="text-fg-2">
                    {EXIT_REASON_LABEL[x.reason]}
                    {x.last_day ? ` · last day ${formatDate(x.last_day)}` : ""} · recorded {formatDate(x.raised_on)}
                  </span>
                  {notes[j.id] !== undefined && <span className="w-full text-fg-2">Note: {notes[j.id] ?? "none"}</span>}
                  <span className="ml-auto flex gap-2">
                    {notes[j.id] === undefined && (
                      <button type="button" className="btn btn-sm" onClick={() => showNote(j.id)}>
                        Show note
                      </button>
                    )}
                    {st !== "left" && (
                      <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => run(`w:${j.id}`, "/api/exits", { action: "withdraw", actorId: me.id, employeeId: j.id }, `${first(j)}'s plan is restored exactly as it was.`)}>
                        {busy === `w:${j.id}` ? <Loader2 className="spin h-4 w-4" aria-hidden /> : <RotateCcw className="h-4 w-4" aria-hidden />}
                        {x.kind === "leaving" ? "Resignation withdrawn" : "Joining after all"}
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {me.role === "hr" && !snap.employees.some((e) => e.name === demoName) && (
        <p className="mt-4 flex flex-wrap items-center gap-2 text-[14px]">
          <button type="button" className="btn btn-sm" disabled={!!busy} onClick={addDemo}>
            {busy === "demo" ? <Loader2 className="spin h-4 w-4" aria-hidden /> : <UserPlus className="h-4 w-4" aria-hidden />} Add a demo joiner who started 20 days ago
          </button>
          <span className="meta">To try “Leaving” without touching the five brief joiners. Removable under Add joiner.</span>
        </p>
      )}
    </Section>
  );
}

// ------------------------------------------------------------------ HR: early exits

export function EarlyExits({ snap }: { snap: Snapshot }) {
  const e = earlyExits(snap.exits ?? []);
  return (
    <Section title="Early exits (first 90 days)" subtitle="People who didn't join or left early — recorded facts, not predictions" icon={LogOut} info="early_exits" id="early-exits">
      {e.total === 0 ? (
        <Empty title="No early exits">When HR or a manager records “Not joining” or “Leaving”, it shows up here.</Empty>
      ) : (
        <div className="space-y-5">
          <dl className="grid grid-cols-3 gap-2">
            {[
              ["Early exits", e.total, "first 90 days"],
              ["Before Day 1", e.preJoining, "not joining"],
              ["Days 1–90", e.during, "leaving"],
            ].map(([label, n, sub]) => (
              <div key={label as string} className="rounded-[10px] border-2 border-edge bg-surface px-3 py-2">
                <dt className="label">{label}</dt>
                <dd className="font-display text-3xl font-bold tabular-nums">{n}</dd>
                <dd className="meta">{sub}</dd>
              </div>
            ))}
          </dl>
          <div>
            <div className="label mb-2">By reason</div>
            {e.reasons ? (
              <ul className="flex flex-wrap gap-2">
                {e.reasons.map((r) => (
                  <li key={r.reason} className="chip bg-neutral-soft normal-case tracking-normal">
                    {r.label} · <span className="tabular-nums">{r.count}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[14px] text-fg-2">{NOT_ENOUGH} — reasons appear once there are at least {EXIT.MIN_GROUP} exits.</p>
            )}
          </div>
          <div>
            <div className="label mb-2">By department</div>
            <table className="w-full text-left text-[14px]">
              <thead>
                <tr className="border-b-2 border-edge">
                  <th scope="col" className="py-1.5 pr-3 font-semibold">Department</th>
                  <th scope="col" className="py-1.5 pr-3 font-semibold">Exits</th>
                  <th scope="col" className="py-1.5 font-semibold">Reasons</th>
                </tr>
              </thead>
              <tbody>
                {e.byDepartment.map((d) => (
                  <tr key={d.department} className="border-b-[1.5px] border-line last:border-0">
                    <td className="py-2 pr-3">{d.department}</td>
                    <td className="py-2 pr-3 tabular-nums">{d.count}</td>
                    <td className="py-2 text-fg-2">{d.reasons ? d.reasons.map((r) => `${r.label} ${r.count}`).join(" · ") : NOT_ENOUGH}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="meta mt-2 flex items-start gap-1.5">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> Reasons are shown only for groups of {EXIT.MIN_GROUP} or more exits, so no one&apos;s reason can be singled out. No one gets an “attrition risk” score.
            </p>
          </div>
        </div>
      )}
    </Section>
  );
}

// ------------------------------------------------------------------ the leaver's own view

export function ExitedJoinerView({ snap, me }: { snap: Snapshot; me: Employee }) {
  const s = joinerSummary(snap, me);
  const exit = s.exit!;
  const st = exitState(exit, snap.today);
  const list = exitChecklist(s.tasks, exit, snap.today);
  const history = s.tasks.filter((t) => t.origin !== "exit").sort((a, b) => a.due_date.localeCompare(b.due_date));
  const surveyTask = s.tasks.find((t) => t.id === `${me.id}__${EXIT_SURVEY_TASK}`);
  const hr = snap.employees.find((e) => e.role === "hr") ?? null;
  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={`${EXIT_STATE_LABEL[st]} · ${me.department}`}
        title={`Hi ${first(me)}`}
        highlight={first(me)}
        subtitle={st === "not_joining" ? `${me.designation} · your onboarding plan is closed` : st === "left" ? `${me.designation} · last working day ${formatDate(exit.last_day!)}` : `${me.designation} · last working day ${formatDate(exit.last_day!)}`}
      />
      <div role="status" className="panel flex flex-wrap items-start gap-3 border-l-8 bg-warn-soft p-4" style={{ borderLeftColor: "var(--warn)" }}>
        <CalendarClock className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1 text-[15px] leading-6">
          {st === "not_joining" && <p><b>You won&apos;t be joining.</b> Your pre-joining tasks are closed — nothing more to do. If that changes, talk to {hr?.name ?? "HR"}.</p>}
          {st === "leaving" && (
            <p>
              <b>You&apos;re leaving{list.daysLeft !== null ? ` — ${list.daysLeft === 0 ? "today is your last working day" : `${list.daysLeft} day${list.daysLeft === 1 ? "" : "s"} to your last working day`}` : ""}.</b> Your onboarding plan has switched to a short exit checklist. Your onboarding history stays here, read-only.
            </p>
          )}
          {st === "left" && <p><b>You left on {formatDate(exit.last_day!)}.</b> This profile is read-only and access has ended <span className="chip bg-neutral-soft normal-case tracking-normal">demo</span>. Thank you for your time with us.</p>}
        </div>
      </div>

      {exit.kind === "leaving" && (
        <>
          <MetricStrip>
            <Metric label="Last working day" value={list.daysLeft !== null && list.daysLeft >= 0 ? list.daysLeft : 0} unit={list.daysLeft === 1 ? "day to go" : "days to go"} sub={formatDate(exit.last_day!)} />
            <Metric label="Exit checklist" value={`${list.done}/${list.tasks.length}`} unit="done" sub="return kit, handover, letters" />
            <Metric label="Late" value={list.late.length} unit={list.late.length === 1 ? "item" : "items"} sub="on the exit checklist" tone={list.late.length ? "bad" : undefined} />
          </MetricStrip>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:gap-8">
            <Section title="Exit checklist" subtitle="Who does what before your last day" icon={LogOut} className="lg:col-span-2" id="exit-checklist">
              <TaskList tasks={list.tasks} snap={snap} me={me} emptyTitle="Nothing to do" />
              <p className="meta mt-2">Access removal and the final settlement are demo steps — nothing reaches real IT or Finance systems.</p>
            </Section>
            <Section title="Anonymous exit survey" subtitle="Optional — 5 short questions to help future joiners" icon={ShieldCheck} id="exit-survey">
              {surveyTask?.status === "completed" ? <Empty title="Thank you">Your answers were saved without your name or id.</Empty> : st === "left" ? <Empty title="Closed">The survey closed with your last working day.</Empty> : <ExitSurveyForm me={me} />}
            </Section>
          </div>
          <MyLetters snap={snap} me={me} />
        </>
      )}

      <Section title="Your people" subtitle="Who to talk to" icon={ShieldCheck}>
        <div className="divide-y-[1.5px] divide-line">
          <PersonRow person={s.manager} role="Manager" />
          <PersonRow person={hr} role="People Partner · letters & settlement" />
        </div>
      </Section>

      <Section title="Onboarding history" subtitle="Read-only — what you did, and what was closed when plans changed" icon={CalendarClock} id="history">
        <HistoryList tasks={history} />
      </Section>
    </div>
  );
}

function HistoryList({ tasks }: { tasks: Task[] }) {
  const done = tasks.filter((t) => t.status === "completed").length;
  return (
    <div>
      <p className="meta mb-2">
        {done} completed · {tasks.length - done} closed as not needed
      </p>
      <ul className="max-h-[420px] divide-y-[1.5px] divide-line overflow-auto rounded-[10px] border-2 border-edge bg-surface">
        {tasks.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-[14px]">
            <span className={`min-w-0 flex-1 ${t.status === "completed" ? "" : "text-fg-2"}`}>{t.title}</span>
            <span className={`chip normal-case tracking-normal ${t.status === "completed" ? "bg-ok-soft" : "bg-neutral-soft"}`}>{t.status === "completed" ? "Completed" : t.closed_reason ? CLOSED_LABEL[t.closed_reason] : "Not needed"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ExitSurveyForm({ me }: { me: Employee }) {
  const { post } = useData();
  const [a, setA] = useState<Record<string, number>>({});
  const [helped, setHelped] = useState<ExitHelped | "">("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ready = EXIT_SURVEY_QUESTIONS.every((q) => a[q.key]) && helped;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await post("/api/exits/survey", { actorId: me.id, answers: { ...a, helped, text } });
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="meta">{EXIT_SURVEY_INTRO}</p>
      {EXIT_SURVEY_QUESTIONS.map((q) => (
        <fieldset key={q.key}>
          <legend className="mb-1.5 text-[14px] font-semibold">{q.label}</legend>
          <div className="flex gap-1.5" role="radiogroup" aria-label={q.label}>
            {[1, 2, 3, 4, 5].map((n) => (
              <label key={n} className={`grid h-9 w-9 cursor-pointer place-items-center rounded-[8px] border-2 border-edge text-[14px] font-semibold ${a[q.key] === n ? "bg-accent text-accent-fg" : "bg-surface"}`}>
                <input type="radio" className="sr-only" name={q.key} value={n} checked={a[q.key] === n} onChange={() => setA((x) => ({ ...x, [q.key]: n }))} />
                {n}
              </label>
            ))}
          </div>
          <div className="meta mt-1 flex justify-between">
            <span>1 · {q.low}</span>
            <span>5 · {q.high}</span>
          </div>
        </fieldset>
      ))}
      <label className={field}>
        <span className="text-[14px] font-semibold">What would have helped most?</span>
        <select className="select w-full" value={helped} onChange={(e) => setHelped(e.target.value as ExitHelped)}>
          <option value="">Choose one…</option>
          {Object.entries(EXIT_HELPED).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </label>
      <label className={field}>
        <span className="text-[14px] font-semibold">Anything else? (optional)</span>
        <textarea className="input min-h-20" value={text} maxLength={EXIT.SURVEY_TEXT_MAX} onChange={(e) => setText(e.target.value)} />
      </label>
      {err && <p className="text-[14px] font-semibold text-bad" role="alert">{err}</p>}
      <button type="submit" className="btn-primary btn-sm" disabled={!ready || busy}>
        {busy ? <Loader2 className="spin h-4 w-4" aria-hidden /> : null} Send anonymously
      </button>
    </form>
  );
}
