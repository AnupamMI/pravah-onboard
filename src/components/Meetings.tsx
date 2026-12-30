"use client";
// Meetings calendar, one component for every role: the joiner's "My meetings", a manager's or buddy's joiners'
// meetings, and HR's whole calendar (filters + double-bookings highlighted). Week view + upcoming list; "Add to
// calendar" downloads a real .ics file (built in the browser). Postpone only REQUESTS a new time: the Follow-up agent
// drafts the reschedule and the notices, and nothing changes until someone approves it. Preview mode: no writes.
import { AlertTriangle, CalendarClock, CalendarDays, CalendarPlus, Check, ChevronLeft, ChevronRight, Download, MapPin, MessagesSquare, Users } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useData } from "@/lib/client/data";
import { addDays, formatDate } from "@/lib/dates";
import {
  MEETING_KIND_LABEL,
  MEETING_RULES,
  MEETING_STATUS_LABEL,
  dayLabel,
  findConflicts,
  icsFileName,
  isActive,
  isMissed,
  meetingIcs,
  slotAt,
  slotLabel,
  slotProblem,
  upcoming,
  weekDays,
  weekStart,
  withPending,
} from "@/lib/meetings";
import { rescheduleApprover } from "@/lib/agents/meetings";
import { canMarkMeetingDone, canPostponeMeeting, visibleJoiners } from "@/lib/permissions";
import { PREVIEW_NOTE } from "@/lib/preview";
import type { AppEvent, Employee, Meeting, Snapshot } from "@/lib/types";
import { Empty, Modal, Section, ShowAll } from "./ui";

type Mode = "joiner" | "team" | "hr";
const first = (name: string) => name.split(" ")[0];
/** Start times offered: every half hour from 09:30 to 18:00 (IST). */
const TIMES = Array.from({ length: 18 }, (_, i) => 9 * 60 + 30 + i * 30).map((m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${m % 60 ? "30" : "00"}`);

export function MeetingsSection({ snap, me, mode }: { snap: Snapshot; me: Employee; mode: Mode }) {
  const people = snap.employees;
  const joiners = mode === "joiner" ? [me] : visibleJoiners(me, people);
  const [dept, setDept] = useState("");
  const [joinerId, setJoinerId] = useState("");
  const ids = new Set(joiners.filter((j) => (!dept || j.department === dept) && (!joinerId || j.id === joinerId)).map((j) => j.id));
  const meetings = (snap.meetings ?? []).filter((m) => ids.has(m.joiner_id));
  // Double-bookings across everyone this person can see (HR: the whole company).
  const conflicts = useMemo(() => (mode === "hr" ? findConflicts(snap.meetings ?? []) : []), [mode, snap.meetings]);
  const clashIds = new Set(conflicts.flatMap((c) => c.meeting_ids));
  const missed = meetings.filter((m) => isMissed(m, snap.today));
  const next = upcoming(meetings, snap.today);
  const title = mode === "joiner" ? "My meetings" : mode === "hr" ? "Meetings" : "Meetings";
  const subtitle = mode === "joiner" ? "Who, when and where — add any of them to your calendar" : mode === "hr" ? "Every joiner's meetings, with double-bookings flagged" : me.role === "buddy" ? "The meetings you're in with your buddy joiners" : "Your joiners' meetings — postpone one, or approve a new time someone else asked for";

  return (
    <Section title={title} subtitle={subtitle} icon={CalendarDays} info="meetings" id="meetings" count={next.length}>
      {snap.preview && (
        <p className="meta mb-3" role="note">
          {PREVIEW_NOTE}. Meetings are shown as they were on {formatDate(snap.today)}.
        </p>
      )}
      {mode === "hr" && (
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1">
            <span className="label">Department</span>
            <select className="input" value={dept} onChange={(e) => setDept(e.target.value)}>
              <option value="">All departments</option>
              {[...new Set(joiners.map((j) => j.department))].sort().map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">Joiner</span>
            <select className="input" value={joinerId} onChange={(e) => setJoinerId(e.target.value)}>
              <option value="">All joiners</option>
              {joiners
                .filter((j) => !dept || j.department === dept)
                .map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
      )}
      {mode === "hr" && conflicts.length > 0 && <Conflicts conflicts={conflicts} snap={snap} />}
      {missed.length > 0 && (
        <div className="mb-4 rounded-[12px] border-[1.5px] border-edge bg-warn-soft p-3">
          <div className="label mb-2">Missed — not marked done</div>
          <ul className="space-y-2">
            {missed.map((m) => (
              <MeetingRow key={m.id} m={m} snap={snap} me={me} mode={mode} clash={clashIds.has(m.id)} />
            ))}
          </ul>
          <p className="meta mt-2">The Follow-up agent proposes a new time for each one; it changes only when someone approves it.</p>
        </div>
      )}
      <WeekView meetings={meetings} snap={snap} mode={mode} clashIds={clashIds} />
      <Upcoming list={next} snap={snap} me={me} mode={mode} clashIds={clashIds} />
      <TeamChatFeed events={snap.events} snap={snap} />
    </Section>
  );
}

// ------------------------------------------------------------------ week view (Mon–Fri)
function WeekView({ meetings, snap, mode, clashIds }: { meetings: Meeting[]; snap: Snapshot; mode: Mode; clashIds: Set<string> }) {
  const [offset, setOffset] = useState(0);
  const monday = addDays(weekStart(snap.today), offset * 7);
  const days = weekDays(monday);
  const joinerName = (id: string) => first(snap.employees.find((e) => e.id === id)?.name ?? "");
  return (
    <div className="mb-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-[17px] font-bold">
          Week of {formatDate(monday)}
          {offset === 0 && <span className="meta ml-2 font-normal">this week</span>}
        </h3>
        <div className="flex gap-1.5">
          <button type="button" className="btn btn-sm" onClick={() => setOffset((o) => o - 1)} aria-label="Previous week">
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setOffset(0)} disabled={offset === 0}>
            This week
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setOffset((o) => o + 1)} aria-label="Next week">
            <ChevronRight className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </div>
      <ol className="grid grid-cols-1 gap-2 sm:grid-cols-5">
        {days.map((d) => {
          const list = meetings.filter((m) => m.date === d && m.status !== "cancelled");
          const isToday = d === snap.today;
          return (
            <li key={d} className={`min-h-[84px] rounded-[12px] border-[1.5px] p-2 ${isToday ? "border-edge bg-accent-soft" : "border-line bg-raised"}`} aria-label={`${dayLabel(d)}${isToday ? ", today" : ""}: ${list.length} meeting${list.length === 1 ? "" : "s"}`}>
              <div className="label mb-1.5">
                {dayLabel(d)}
                {isToday && " · today"}
              </div>
              {list.length === 0 ? (
                <span className="meta">—</span>
              ) : (
                <ul className="space-y-1.5">
                  {list.map((m) => (
                    <li key={m.id} className={`rounded-[8px] border-[1.5px] px-2 py-1 text-[13px] leading-snug ${clashIds.has(m.id) ? "border-bad bg-bad-soft" : "border-line bg-surface"}`}>
                      <span className="num font-semibold">{m.start_time}</span> {m.title}
                      {mode !== "joiner" && <span className="text-fg-2"> · {joinerName(m.joiner_id)}</span>}
                      {m.status === "done" && <span className="text-fg-2"> · done</span>}
                      {clashIds.has(m.id) && (
                        <span className="ml-1 font-semibold text-bad">
                          <AlertTriangle className="inline h-3.5 w-3.5" aria-hidden /> double-booked
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// ------------------------------------------------------------------ upcoming list
function Upcoming({ list, snap, me, mode, clashIds }: { list: Meeting[]; snap: Snapshot; me: Employee; mode: Mode; clashIds: Set<string> }) {
  const [all, setAll] = useState(false);
  const LIMIT = 4;
  if (!list.length) return <Empty title="No upcoming meetings">Everything in the first 90 days is behind you.</Empty>;
  const shown = all ? list : list.slice(0, LIMIT);
  return (
    <div>
      <h3 className="mb-2 font-display text-[17px] font-bold">Upcoming</h3>
      <ul className="space-y-2">
        {shown.map((m) => (
          <MeetingRow key={m.id} m={m} snap={snap} me={me} mode={mode} clash={clashIds.has(m.id)} />
        ))}
      </ul>
      <ShowAll total={list.length} shown={shown.length} open={all} onToggle={() => setAll((v) => !v)} />
    </div>
  );
}

function MeetingRow({ m, snap, me, mode, clash }: { m: Meeting; snap: Snapshot; me: Employee; mode: Mode; clash: boolean }) {
  const { post, notify } = useData();
  const [postponing, setPostponing] = useState(false);
  const [busy, setBusy] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const people = snap.employees;
  const joiner = people.find((e) => e.id === m.joiner_id);
  const names = m.attendee_ids.map((id) => people.find((e) => e.id === id)?.name ?? id);
  const preview = !!snap.preview;
  const canMove = !!joiner && canPostponeMeeting(me, joiner, m.attendee_ids) && isActive(m);
  // Who approves a change I asked for (never me): "HR" or the manager's name.
  const approver = joiner && m.request?.by === me.id ? rescheduleApprover(joiner, me.id, people) : undefined;
  const canDone = !!joiner && canMarkMeetingDone(me, joiner, m.attendee_ids) && isActive(m) && m.date <= snap.today;
  const download = () => {
    // A real calendar file, built in the browser — nothing is sent anywhere.
    const blob = new Blob([meetingIcs(m, people)], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = icsFileName(m);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const markDone = async () => {
    setBusy(true);
    try {
      await post("/api/meetings", { action: "done", actorId: me.id, meetingId: m.id });
      notify(`Marked “${m.title}” done`, "verified");
    } catch (e) {
      notify((e as Error).message, "info");
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className={`rounded-[12px] border-[1.5px] px-3 py-2.5 ${clash ? "border-bad bg-bad-soft" : "border-line bg-raised"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold">
            {m.title}
            {mode !== "joiner" && joiner && <span className="font-normal text-fg-2"> · {joiner.name}</span>}
          </div>
          <div className="meta mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
            <span>
              <CalendarClock className="mr-1 inline h-3.5 w-3.5" aria-hidden />
              {slotLabel({ date: m.date, start: m.start_time, end: m.end_time })} IST
            </span>
            <span>
              <MapPin className="mr-1 inline h-3.5 w-3.5" aria-hidden />
              {m.location}
              {m.link ? ` · ${m.link}` : ""}
            </span>
            <span>
              <Users className="mr-1 inline h-3.5 w-3.5" aria-hidden />
              {names.join(", ")}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <span className="chip">{MEETING_KIND_LABEL[m.kind]}</span>
            {m.status !== "scheduled" && <span className={`chip ${m.status === "done" ? "bg-ok-soft" : "bg-warn-soft"}`}>{MEETING_STATUS_LABEL[m.status]}</span>}
            {m.prev_slot && <span className="meta">was {slotLabel(m.prev_slot)}</span>}
            {m.request &&
              (mode === "joiner" ? (
                // The joiner sees that a change was asked for — not who asked, why, or the time asked for.
                <span className="chip bg-warn-soft">Time change requested — waiting for approval</span>
              ) : (
                <span className="chip bg-warn-soft">
                  Move to {slotLabel(m.request.slot)} — {approver ? `needs approval from ${approver.role === "hr" ? "HR" : approver.name}` : "waiting for approval"}
                </span>
              ))}
            {clash && (
              <span className="chip bg-bad-soft">
                <AlertTriangle className="mr-1 inline h-3.5 w-3.5" aria-hidden />
                Double-booked
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className="btn btn-sm" onClick={download} aria-label={`Add “${m.title}” on ${dayLabel(m.date)} to your calendar (.ics file)`}>
            <Download className="h-4 w-4" aria-hidden /> Add to calendar
          </button>
          {canDone && (
            <button type="button" className="btn btn-sm" onClick={markDone} disabled={busy || preview} title={preview ? PREVIEW_NOTE : undefined} aria-label={`Mark “${m.title}” done`}>
              <Check className="h-4 w-4" aria-hidden /> Done
            </button>
          )}
          {canMove && (
            <button ref={btn} type="button" className="btn btn-sm" onClick={() => setPostponing(true)} disabled={preview} title={preview ? PREVIEW_NOTE : undefined} aria-haspopup="dialog" aria-label={`Postpone “${m.title}”`}>
              <CalendarPlus className="h-4 w-4" aria-hidden /> Postpone
            </button>
          )}
        </div>
      </div>
      {postponing && (
        <PostponeDialog
          m={m}
          snap={snap}
          me={me}
          onClose={() => {
            setPostponing(false);
            btn.current?.focus();
          }}
        />
      )}
    </li>
  );
}

// ------------------------------------------------------------------ postpone (a request; the agent drafts, a person approves)
function PostponeDialog({ m, snap, me, onClose }: { m: Meeting; snap: Snapshot; me: Employee; onClose: () => void }) {
  const { post, notify } = useData();
  const [date, setDate] = useState(() => {
    let d = addDays(snap.today, 1);
    while ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) d = addDays(d, 1);
    return d;
  });
  const [start, setStart] = useState(TIMES.includes(m.start_time) ? m.start_time : "11:30");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const slot = slotAt(m, date, start);
  // The same rules the server applies (it checks again with everyone's meetings).
  const problem = slotProblem(m, slot, withPending(snap.meetings ?? [], m.id), snap.today, snap.employees);
  const joiner = snap.employees.find((e) => e.id === m.joiner_id);
  const approver = joiner ? rescheduleApprover(joiner, me.id, snap.employees) : undefined;
  const approverName = approver ? (approver.role === "hr" ? "HR" : approver.name) : "someone else";
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problem || reason.trim().length < 3) return;
    setBusy(true);
    setError(null);
    try {
      const res = await post<{ proposal: string | null }>("/api/meetings", { action: "postpone", actorId: me.id, meetingId: m.id, date, start, reason: reason.trim() });
      notify(res.proposal ? `Reschedule drafted — needs approval from ${approverName}` : "Postpone saved — the Follow-up agent drafts it on its next run", "info");
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={`Postpone “${m.title}”`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-fg-2">
          Now: {slotLabel({ date: m.date, start: m.start_time, end: m.end_time })}. Pick a new time — the Follow-up agent drafts a notice to each of the {m.attendee_ids.length} attendees, and nothing changes until {approverName} approves it (you can’t approve your own request).
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="label">New day</span>
            <input type="date" className="input" value={date} min={snap.today} onChange={(e) => setDate(e.target.value)} required />
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">Start (IST)</span>
            <select className="input" value={start} onChange={(e) => setStart(e.target.value)}>
              {TIMES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="flex flex-col gap-1">
          <span className="label">Reason (short)</span>
          <input className="input" value={reason} maxLength={MEETING_RULES.REASON_MAX} onChange={(e) => setReason(e.target.value)} placeholder="e.g. I'm at a client site that day" required minLength={3} />
        </label>
        <p className={`text-[14px] ${problem ? "font-semibold text-bad" : "text-fg-2"}`} role="status">
          {problem ? problem : `New time: ${slotLabel(slot)} — nobody is double-booked.`}
        </p>
        {error && (
          <p role="alert" className="font-semibold text-bad">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !!problem || reason.trim().length < 3 || !!snap.preview}>
            {busy ? "Drafting notices…" : "Ask to postpone"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ conflicts (HR)
function Conflicts({ conflicts, snap }: { conflicts: ReturnType<typeof findConflicts>; snap: Snapshot }) {
  const name = (id: string) => snap.employees.find((e) => e.id === id)?.name ?? id;
  const title = (id: string) => snap.meetings.find((m) => m.id === id)?.title ?? id;
  return (
    <div className="mb-4 rounded-[12px] border-[1.5px] border-bad bg-bad-soft p-3" role="status">
      <div className="label mb-1.5 flex items-center gap-1.5">
        <AlertTriangle className="h-4 w-4" aria-hidden /> {conflicts.length} double-booking{conflicts.length === 1 ? "" : "s"}
      </div>
      <ul className="space-y-1 text-[14px]">
        {conflicts.map((c) => (
          <li key={`${c.person}-${c.meeting_ids.join("-")}`}>
            <b>{name(c.person)}</b> on {slotLabel(c.slot)}: “{title(c.meeting_ids[0])}” and “{title(c.meeting_ids[1])}”
          </li>
        ))}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------ team chat (demo): approved notices, never really sent
function TeamChatFeed({ events, snap }: { events: AppEvent[]; snap: Snapshot }) {
  const notices = events.filter((e) => e.action === "meeting.notice_sent_simulated").slice(0, 5);
  if (!notices.length) return null;
  return (
    <div className="mt-5 rounded-[12px] border-[1.5px] border-line bg-surface-2 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="label flex items-center gap-1.5">
          <MessagesSquare className="h-4 w-4" aria-hidden /> Team chat (demo)
        </span>
        <span className="chip">Demo — not really sent</span>
      </div>
      <ul className="space-y-2">
        {notices.map((e) => {
          const a = (e.after ?? {}) as { to_name?: string; subject?: string; text?: string };
          const by = snap.employees.find((p) => p.id === e.actor)?.name ?? e.actor;
          return (
            <li key={e.id} className="rounded-[10px] border-[1.5px] border-line bg-raised px-3 py-2 text-[14px]">
              <div className="font-semibold">
                To {a.to_name} · {a.subject}
              </div>
              <details>
                <summary className="meta cursor-pointer">Read the notice (approved by {by})</summary>
                <p className="mt-1 whitespace-pre-line text-fg-2">{a.text}</p>
              </details>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
