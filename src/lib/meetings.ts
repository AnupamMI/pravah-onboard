// Meetings calendar: first-90-day meetings for each joiner. Pure and tested — the seed, time travel, conflicts (the
// same person double-booked), missed meetings, the next free slot, per-role scoping and the .ics file. Rules decide
// every who / when / what; the LLM only words the notices (src/lib/agents/drafts.ts).
import { addDays, diffDays, formatDate } from "./dates";
import { buildIcs, type CalEvent } from "./ics";
import type { Employee, Meeting, MeetingKind, MeetingSlot, MeetingStatus, Snapshot, Task } from "./types";

export const MEETING_KIND_LABEL: Record<MeetingKind, string> = {
  hr_session: "HR session",
  manager_1on1: "1:1 with manager",
  buddy_lunch: "Buddy lunch",
  buddy_coffee: "Buddy coffee",
  team_intro: "Team intro",
  check_in_30: "Day-30 check-in",
  check_in_60: "Day-60 check-in",
  check_in_90: "Day-90 check-in",
  cohort: "Joining cohort",
  shadowing: "Role shadowing",
};
export const MEETING_STATUS_LABEL: Record<MeetingStatus, string> = { scheduled: "Scheduled", postponed: "Moved", cancelled: "Cancelled", done: "Done" };

export const MEETING_RULES = {
  /** Working hours for a new slot (IST). */
  DAY_START: "09:30",
  DAY_END: "18:30",
  /** Start times tried, in order, when the agent looks for a free slot (the meeting's own time first). */
  SLOTS: ["10:00", "11:30", "14:30", "16:00"],
  /** Working days searched for a free slot. */
  SEARCH_DAYS: 10,
  REASON_MAX: 140,
} as const;

const OFFICE = "AceVector Bengaluru";
const first = (name: string) => name.split(" ")[0];

// ------------------------------------------------------------------ time helpers
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** 0 = Sunday … 6 = Saturday. */
export const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
export const isWeekend = (date: string) => weekday(date) === 0 || weekday(date) === 6;
/** The same day, or the next Monday for a weekend. */
export const toWeekday = (date: string) => (weekday(date) === 6 ? addDays(date, 2) : weekday(date) === 0 ? addDays(date, 1) : date);
const durationOf = (s: Pick<MeetingSlot, "start" | "end">) => minutes(s.end) - minutes(s.start);
export const slotOf = (m: Pick<Meeting, "date" | "start_time" | "end_time">): MeetingSlot => ({ date: m.date, start: m.start_time, end: m.end_time });
const sameSlot = (a: MeetingSlot, b: MeetingSlot) => a.date === b.date && a.start === b.start && a.end === b.end;
const validTime = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "Mon 5 Jan" */
export const dayLabel = (date: string) => `${DAY_NAMES[weekday(date)]} ${formatDate(date)}`;
/** "Mon 5 Jan, 11:30–12:00" */
export const slotLabel = (s: MeetingSlot) => `${dayLabel(s.date)}, ${s.start}–${s.end}`;

export const isActive = (m: Pick<Meeting, "status">) => m.status === "scheduled" || m.status === "postponed";
/** Time passed and nobody marked it done (and no postpone is waiting). A meeting today isn't missed yet. */
export const isMissed = (m: Meeting, today: string) => isActive(m) && m.date < today && !m.request;

// ------------------------------------------------------------------ seed
interface Spec {
  kind: MeetingKind;
  day: number;
  start: string;
  end: string;
  title: (j: Employee, p: People) => string;
  who: (p: People) => (Employee | null)[];
  where: "office" | "lunch" | "video";
  task?: string;
  key?: string;
}
interface People {
  joiner: Employee;
  manager: Employee | null;
  buddy: Employee | null;
  hr: Employee | null;
}

const SPECS: Spec[] = [
  { kind: "hr_session", day: 0, start: "11:00", end: "12:00", title: () => "Welcome & business orientation", who: (p) => [p.hr], where: "office", task: "business_orientation" },
  { kind: "buddy_lunch", day: 0, start: "13:00", end: "14:00", title: (_, p) => `Buddy lunch${p.buddy ? ` with ${first(p.buddy.name)}` : ""}`, who: (p) => [p.buddy], where: "lunch", task: "buddy_lunch" },
  { kind: "team_intro", day: 1, start: "10:30", end: "11:15", title: (j) => `${j.department} team introduction`, who: (p) => [p.manager, p.buddy], where: "video" },
  { kind: "manager_1on1", day: 3, start: "16:00", end: "16:45", key: "kra", title: (_, p) => `KRA conversation${p.manager ? ` with ${first(p.manager.name)}` : ""}`, who: (p) => [p.manager], where: "office", task: "kra" },
  // Week 4: the joining cohort meets the CEO (HR runs it). Linked to the plan's cohort activity.
  { kind: "cohort", day: 23, start: "14:00", end: "15:00", title: () => "Week-4 cohort: CEO & Unscripted", who: (p) => [p.hr], where: "office", task: "cohort_ceo" },
  ...[14, 21, 35, 49, 63, 77].map((d): Spec => ({ kind: "manager_1on1", day: d, start: "15:00", end: "15:30", key: `d${d}`, title: (_, p) => `1:1${p.manager ? ` with ${first(p.manager.name)}` : ""}`, who: (p) => [p.manager], where: "video" })),
  { kind: "check_in_30", day: 30, start: "11:30", end: "12:00", title: () => "Day-30 check-in", who: (p) => [p.manager, p.hr], where: "office" },
  { kind: "check_in_60", day: 60, start: "11:30", end: "12:00", title: () => "Day-60 check-in", who: (p) => [p.manager, p.hr], where: "video" },
  { kind: "check_in_90", day: 90, start: "11:30", end: "12:15", title: () => "Day-90 milestone check", who: (p) => [p.manager, p.hr], where: "office", task: "milestone90" },
];

/** Seed exceptions that make the demo tell its story (all fictional):
 *  Sneha's KRA conversation was cancelled (Ananya was travelling in week 2 — her manager note says so); her Day-30
 *  check-in was missed (the Follow-up agent proposes a new time); her Day-35 1:1 is booked on top of Rohan's Day-90
 *  check (Ananya double-booked — HR's calendar shows the conflict). */
const SEED_STATUS: Record<string, MeetingStatus> = { mt_sneha_manager_1on1_kra: "cancelled", mt_sneha_check_in_30: "scheduled" };
// Sneha missed her Week-4 cohort (Day 23): she joins the next cohort session, with Priya's cohort.
const SEED_MOVE: Record<string, { like: string }> = { mt_sneha_manager_1on1_d35: { like: "mt_rohan_check_in_90" }, mt_sneha_cohort: { like: "mt_priya_cohort" } };

const meetingId = (joiner: Employee, s: Spec) => `mt_${joiner.id.replace(/^emp_/, "")}_${s.kind}${s.key ? `_${s.key}` : ""}`;
/** A fictional video-room name (never a URL — nothing to click). */
const linkFor = (id: string) => `Video room ${id.replace(/^mt_/, "").replace(/_/g, "-")}`;

/** One joiner's first-90-day meetings. `today`: meetings before it are done (seed), `createdOn`: for a joiner added later. */
export function meetingsFor(joiner: Employee, tasks: Task[], people: Employee[], today: string, createdOn: string | null = null): Meeting[] {
  if (!joiner.joining_date) return [];
  const p: People = {
    joiner,
    manager: people.find((e) => e.id === joiner.manager_id) ?? null,
    buddy: people.find((e) => e.id === joiner.buddy_id) ?? null,
    hr: people.find((e) => e.role === "hr") ?? null,
  };
  return SPECS.map((s): Meeting => {
    const id = meetingId(joiner, s);
    const date = toWeekday(addDays(joiner.joining_date!, s.day));
    const task = s.task ? tasks.find((t) => t.id === `${joiner.id}__${s.task}`) : undefined;
    const done = date < today;
    return {
      id,
      title: s.title(joiner, p),
      kind: s.kind,
      joiner_id: joiner.id,
      attendee_ids: [joiner.id, ...s.who(p).filter((e): e is Employee => !!e).map((e) => e.id)].filter((x, i, a) => a.indexOf(x) === i),
      date,
      start_time: s.start,
      end_time: s.end,
      location: s.where === "video" ? "Video call" : s.where === "lunch" ? `${OFFICE} — cafeteria, 2nd floor` : `${OFFICE} — meeting room 4B`,
      link: s.where === "video" ? linkFor(id) : null,
      status: done ? "done" : "scheduled",
      task_id: task?.id ?? null,
      prev_slot: null,
      reschedule_reason: null,
      rescheduled_on: null,
      request: null,
      done_on: done ? date : null,
      created_on: createdOn,
    };
  });
}

/** Buddy coffee (seed only): one upcoming 30-minute coffee per buddy–joiner pair within the next two weeks, at the
 *  first weekday slot from 16:30 where neither of them has another meeting. No plan task — progress is unchanged. */
/** Office holidays in the demo window (fictional company calendar). */
const HOLIDAYS: readonly string[] = ["2026-12-25", "2027-01-01"];
const isWorkingDay = (date: string) => !isWeekend(date) && !HOLIDAYS.includes(date);
/** The first working day after `date` (no weekends, no holidays). */
export function nextWorkingDay(date: string): string {
  let d = addDays(date, 1);
  while (!isWorkingDay(d)) d = addDays(d, 1);
  return d;
}
const COFFEE = { START: "16:30", WITHIN_DAYS: 14 } as const;
/** Working days (no weekends, no listed holidays) from tomorrow, within the coffee window. */
const coffeeDays = (today: string) =>
  Array.from({ length: COFFEE.WITHIN_DAYS }, (_, i) => addDays(today, i + 1)).filter(isWorkingDay);
function coffeeFor(joiner: Employee, buddy: Employee, offset: number, booked: Meeting[], today: string): Meeting | null {
  const id = `mt_${joiner.id.replace(/^emp_/, "")}_buddy_coffee`;
  const days = coffeeDays(today);
  for (const date of [...days.slice(offset % days.length), ...days.slice(0, offset % days.length)]) {
    for (const start of [COFFEE.START, "16:00", "15:30", "17:30"]) {
      const slot = { date, start, end: hhmm(minutes(start) + 30) };
      if (clashesFor([joiner.id, buddy.id], slot, booked).length) continue;
      return {
        id,
        title: `Coffee with ${first(buddy.name)}`,
        kind: "buddy_coffee",
        joiner_id: joiner.id,
        attendee_ids: [joiner.id, buddy.id],
        date,
        start_time: slot.start,
        end_time: slot.end,
        location: `${OFFICE} — café, ground floor`,
        link: null,
        status: "scheduled",
        task_id: null,
        prev_slot: null,
        reschedule_reason: null,
        rescheduled_on: null,
        request: null,
        done_on: null,
        created_on: null,
      };
    }
  }
  return null;
}

/** The demo's meetings for every joiner (with the story exceptions above), plus one upcoming buddy coffee per pair. */
export function seedMeetings(employees: Employee[], tasks: Task[], today: string): Meeting[] {
  const joiners = employees.filter((e) => e.role === "joiner");
  const all = joiners.flatMap((j) => meetingsFor(j, tasks, employees, today));
  const byId = new Map(all.map((m) => [m.id, m]));
  for (const [id, status] of Object.entries(SEED_STATUS)) {
    const m = byId.get(id);
    if (m) Object.assign(m, { status, done_on: status === "done" ? m.date : null });
  }
  for (const [id, { like }] of Object.entries(SEED_MOVE)) {
    const m = byId.get(id);
    const o = byId.get(like);
    if (m && o) Object.assign(m, { date: o.date, start_time: o.start_time, end_time: o.end_time, status: o.date < today ? "done" : "scheduled", done_on: o.date < today ? o.date : null });
  }
  // Spread the coffees over different days (one pair per working day, in joiner order), never on top of anything.
  joiners.forEach((j, i) => {
    const buddy = employees.find((e) => e.id === j.buddy_id);
    const coffee = buddy ? coffeeFor(j, buddy, i, all, today) : null;
    if (coffee) all.push(coffee);
  });
  return all;
}

// ------------------------------------------------------------------ time travel
/** As of the simulated day: created later → hidden; a reschedule, a request or "done" from later → not yet. */
export function meetingsAsOf(meetings: Meeting[], today: string): Meeting[] {
  return meetings
    .filter((m) => !m.created_on || m.created_on <= today)
    .map((m) => {
      let x = m;
      if (x.rescheduled_on && x.rescheduled_on > today && x.prev_slot) x = { ...x, date: x.prev_slot.date, start_time: x.prev_slot.start, end_time: x.prev_slot.end, status: "scheduled", prev_slot: null, reschedule_reason: null, rescheduled_on: null };
      if (x.request && x.request.on > today) x = { ...x, request: null };
      if (x.status === "done" && (!x.done_on || x.done_on > today)) x = { ...x, status: "scheduled", done_on: null };
      return x;
    })
    .sort(byTime);
}
const byTime = (a: Pick<Meeting, "date" | "start_time" | "id">, b: Pick<Meeting, "date" | "start_time" | "id">) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time) || a.id.localeCompare(b.id);

// ------------------------------------------------------------------ conflicts
const overlaps = (a: MeetingSlot, b: MeetingSlot) => a.date === b.date && minutes(a.start) < minutes(b.end) && minutes(b.start) < minutes(a.end);

export interface Conflict {
  person: string;
  slot: MeetingSlot;
  meeting_ids: [string, string];
}

/** Every pair of active meetings that double-books someone. */
/** Two joiners' rows for one cohort session (same kind, same slot) are the same meeting, not a double-booking. */
const sameSession = (a: Meeting, b: Meeting) => a.kind === "cohort" && b.kind === "cohort" && a.date === b.date && a.start_time === b.start_time && a.end_time === b.end_time;

export function findConflicts(meetings: Meeting[]): Conflict[] {
  const active = meetings.filter(isActive);
  const out: Conflict[] = [];
  for (let i = 0; i < active.length; i++)
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i];
      const b = active[j];
      if (!overlaps(slotOf(a), slotOf(b)) || sameSession(a, b)) continue;
      for (const person of a.attendee_ids.filter((p) => b.attendee_ids.includes(p))) out.push({ person, slot: slotOf(a), meeting_ids: [a.id, b.id] });
    }
  return out;
}

/** Other active meetings that would clash with `slot` for any of `people` (the meeting itself excluded). */
export function clashesFor(people: string[], slot: MeetingSlot, meetings: Meeting[], exceptId: string | null = null): { person: string; meeting: Meeting }[] {
  return meetings
    .filter((m) => m.id !== exceptId && isActive(m) && overlaps(slot, slotOf(m)))
    .flatMap((m) => m.attendee_ids.filter((p) => people.includes(p)).map((person) => ({ person, meeting: m })));
}

/** The meetings plus, as extra entries, the target slot of every OTHER pending postpone request: a time someone has
 *  asked for is treated as taken, so two requests can't both aim at the same person's same slot. */
export function withPending(meetings: Meeting[], exceptId: string | null = null): Meeting[] {
  const pending = meetings
    .filter((m) => m.id !== exceptId && m.request && isActive(m))
    .map((m) => ({ ...m, id: `${m.id}#requested`, title: `${m.title} (requested new time)`, date: m.request!.slot.date, start_time: m.request!.slot.start, end_time: m.request!.slot.end, request: null }));
  return [...meetings, ...pending];
}

/** Why a new time can't be used, or null. Rules: a weekday, working hours, not in the past, nobody double-booked. */
export function slotProblem(m: Meeting, slot: MeetingSlot, meetings: Meeting[], today: string, people: Employee[]): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(slot.date) || !validTime(slot.start) || !validTime(slot.end)) return "Pick a date and a time";
  if (slot.date < today) return "Pick a day from today on";
  if (isWeekend(slot.date)) return "Pick a weekday";
  if (minutes(slot.start) < minutes(MEETING_RULES.DAY_START) || minutes(slot.end) > minutes(MEETING_RULES.DAY_END)) return `Pick a time between ${MEETING_RULES.DAY_START} and ${MEETING_RULES.DAY_END}`;
  if (sameSlot(slot, slotOf(m))) return "That's the time it already has";
  const clash = clashesFor(m.attendee_ids, slot, meetings, m.id)[0];
  if (clash) {
    const who = people.find((e) => e.id === clash.person)?.name ?? clash.person;
    return `${who} already has “${clash.meeting.title}” then (${clash.meeting.start_time}–${clash.meeting.end_time})`;
  }
  return null;
}

/** The same length, starting at `start`. */
export const slotAt = (m: Pick<Meeting, "start_time" | "end_time">, date: string, start: string): MeetingSlot => ({ date, start, end: hhmm(minutes(start) + durationOf({ start: m.start_time, end: m.end_time })) });

/** The first free slot from tomorrow on: working days, the meeting's own time first, then the standard times. */
export function nextFreeSlot(m: Meeting, meetings: Meeting[], today: string, people: Employee[] = []): MeetingSlot | null {
  let date = toWeekday(addDays(today, 1));
  for (let d = 0; d < MEETING_RULES.SEARCH_DAYS; d++) {
    for (const start of [m.start_time, ...MEETING_RULES.SLOTS.filter((s) => s !== m.start_time)]) {
      const slot = slotAt(m, date, start);
      if (!slotProblem(m, slot, meetings, today, people)) return slot;
    }
    date = toWeekday(addDays(date, 1));
  }
  return null;
}

/** A joiner added later: their new meetings must not land on anything already booked, nor on each other (joining on a
 *  Friday or a weekend puts day 0 and day 1 on the same weekday). A clashing meeting moves to the first free slot from
 *  its own planned day on (its own time first, then the standard times). Past or done meetings stay as they are. */
export function placeWithoutClashes(fresh: Meeting[], booked: Meeting[], people: Employee[] = []): Meeting[] {
  const placed: Meeting[] = [];
  for (const m of fresh) {
    const taken = [...booked, ...placed];
    if (m.status === "scheduled" && clashesFor(m.attendee_ids, slotOf(m), taken, m.id).length) {
      const slot = nextFreeSlot(m, taken, addDays(m.date, -1), people);
      placed.push(slot ? { ...m, date: slot.date, start_time: slot.start, end_time: slot.end } : m);
    } else placed.push(m);
  }
  return placed;
}

// ------------------------------------------------------------------ scoping (what /api/state sends each person)
/** Who sees a meeting (the same rule as the draft RLS policy on feat/auth-rls):
 *  everyone → the meetings they attend; a manager → also all their joiners' meetings; a buddy → also their buddy
 *  joiners' buddy lunches (never the manager's 1:1s or HR check-ins they aren't in); HR → all. */
export function canSeeMeeting(me: Employee, m: Pick<Meeting, "joiner_id" | "attendee_ids" | "kind">, people: Employee[]): boolean {
  if (me.role === "hr" || m.attendee_ids.includes(me.id)) return true;
  const joiner = people.find((e) => e.id === m.joiner_id);
  if (!joiner) return false;
  if (me.role === "manager") return joiner.manager_id === me.id;
  if (me.role === "buddy") return joiner.buddy_id === me.id && m.kind === "buddy_lunch";
  return false;
}

export function visibleMeetings(snap: Pick<Snapshot, "employees" | "meetings">, viewerId: string): Meeting[] {
  const me = snap.employees.find((e) => e.id === viewerId);
  if (!me) return [];
  const all = snap.meetings ?? [];
  if (me.role === "hr") return all;
  const seen = all.filter((m) => canSeeMeeting(me, m, snap.employees));
  // A joiner sees that a time change was asked for, never who asked, why, or the time asked for.
  return me.role === "joiner" ? seen.map((m) => (m.request ? { ...m, request: { slot: slotOf(m), reason: "", by: "", on: m.request.on } } : m)) : seen;
}

// ------------------------------------------------------------------ calendar file (.ics)
function meetingEvent(m: Meeting, people: Employee[]): CalEvent {
  const names = m.attendee_ids.map((id) => people.find((e) => e.id === id)?.name ?? id);
  return {
    uid: `${m.id}@pravah-onboard.example`,
    title: m.title,
    date: m.date,
    start: m.start_time,
    end: m.end_time,
    location: m.link ? `${m.location} (${m.link})` : m.location,
    description: `${MEETING_KIND_LABEL[m.kind]} · with ${names.join(", ")}. Demo data — fictional people and places.`,
  };
}
export const meetingIcs = (m: Meeting, people: Employee[], now?: Date) => buildIcs([meetingEvent(m, people)], now);
export const icsFileName = (m: Meeting) => `${m.title.replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "meeting"}-${m.date}.ics`;

// ------------------------------------------------------------------ views
/** Monday of the week containing `date`. */
export const weekStart = (date: string) => addDays(date, -((weekday(date) + 6) % 7));
export const weekDays = (monday: string) => Array.from({ length: 5 }, (_, i) => addDays(monday, i));
export const upcoming = (meetings: Meeting[], today: string) => meetings.filter((m) => m.date >= today && m.status !== "cancelled").sort(byTime);

/** "Sneha's Day-30 check-in" — for summaries and notices. */
export function meetingName(m: Meeting, joiner: Employee | undefined): string {
  // Lower-case the first word unless it's an acronym or "Day-30" etc.: "Sneha's buddy lunch with Pooja", "Sneha's KRA conversation".
  const t = /^[A-Z][a-z]/.test(m.title) && !/^Day\b/.test(m.title) ? m.title.charAt(0).toLowerCase() + m.title.slice(1) : m.title;
  return joiner ? `${first(joiner.name)}'s ${t}` : m.title;
}

/** Days since a missed meeting's date. */
export const daysSince = (m: Meeting, today: string) => diffDays(m.date, today);
