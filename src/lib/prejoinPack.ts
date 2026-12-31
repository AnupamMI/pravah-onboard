// The pre-joining pack: one draft per pre-joining activity, written by the AI from the joiner's own plan data, or by
// these rules when the AI is offline or its draft fails the checks. Pure (no I/O): the facts, the rules wording, the
// manager & buddy call slots (via the meetings engine) and the checks every AI draft must pass — no names, dates or
// times that aren't in the facts. A person approves everything; only the welcome email may go out on Autopilot
// (src/lib/autopilot.ts). Sends are simulated: "Demo — not really sent".
import { DAY_ONE, rolePlay, type RolePlay } from "@/data/rolePlaybook";
import type { ActivityKey } from "@/data/plan";
import { addDays, formatDate } from "./dates";
import { isWeekend, placeWithoutClashes } from "./meetings";
import type { Employee, Meeting, Task } from "./types";

export const DRAFT_KINDS = ["welcome_email", "manager_brief", "success_measures", "kra", "calls", "it_readiness"] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];
export type DraftStatus = "draft" | "edited" | "approved" | "sent";
/** Kinds the LLM may write (the call slots come from the meetings engine, never from a model). */
export const LLM_KINDS = ["welcome_email", "manager_brief", "success_measures", "kra", "it_readiness"] as const satisfies readonly DraftKind[];

export interface CallSlot {
  who: "manager" | "buddy";
  person_id: string;
  title: string;
  date: string;
  start: string;
  end: string;
}

export interface AiDraft {
  id: string;
  joiner_id: string;
  kind: DraftKind;
  content: string;
  status: DraftStatus;
  generated_by: "llm" | "rules";
  model: string | null;
  /** Written by the rules for the demo seed (the five seeded joiners). */
  seeded: boolean;
  /** Structured extras: the proposed call slots (kind "calls"). */
  /** slots: the proposed call slots (kind calls); strategy: the welcome-email style the learning chose (src/lib/learning.ts). */
  data: { slots?: CallSlot[]; strategy?: { arm: string; how: string; line: string } } | null;
  approved_by: string | null;
  approved_at: string | null;
  /** KRAs only: the joiner's confirmation, after the manager's approval. */
  confirmed_by: string | null;
  confirmed_at: string | null;
  created_at: string;
  updated_at: string;
}

export const DRAFT_META: Record<DraftKind, { title: string; activity: ActivityKey; to: string; sends: boolean }> = {
  welcome_email: { title: "Welcome email", activity: "welcome_email", to: "the joiner", sends: true },
  manager_brief: { title: "Manager brief", activity: "manager_brief", to: "the manager", sends: false },
  success_measures: { title: "Success measures (30/60/90)", activity: "success_measures", to: "the manager", sends: false },
  kra: { title: "KRA draft", activity: "kra", to: "the manager, then the joiner", sends: false },
  calls: { title: "Manager & buddy calls", activity: "mgr_buddy_calls", to: "the manager and buddy", sends: false },
  it_readiness: { title: "IT readiness reminder", activity: "readiness", to: "the IT desk", sends: true },
};
export const kindForActivity = (key: string): DraftKind | null => (DRAFT_KINDS.find((k) => DRAFT_META[k].activity === key) ?? null) as DraftKind | null;
export const draftId = (joinerId: string, kind: DraftKind) => `drf_${joinerId}__${kind}`;
export const DEMO_NOT_SENT = "Demo — not really sent";

// ------------------------------------------------------------------ facts (everything a draft may use)
export interface PackPerson {
  id: string;
  name: string;
  first: string;
}
export interface PackFacts {
  joiner: PackPerson & { designation: string; department: string; joining_date: string };
  manager: PackPerson | null;
  buddy: PackPerson | null;
  hr: PackPerson | null;
  dayOne: { date: string; arrival: string; venue: string; documents: string[]; meetings: { title: string; start: string; end: string; location: string }[] };
  firstWeek: { date: string; text: string }[];
  calls: CallSlot[];
  readyBy: string;
  sendOn: string;
  play: RolePlay;
}

const person = (e: Employee | null | undefined): PackPerson | null => (e ? { id: e.id, name: e.name, first: e.name.split(" ")[0] } : null);

export function packFacts(joiner: Employee, people: Employee[], tasks: Task[], meetings: Meeting[], today: string): PackFacts {
  const j = joiner.joining_date!;
  const mine = meetings.filter((m) => m.joiner_id === joiner.id && m.status !== "cancelled");
  const week = (d: string) => d >= j && d <= addDays(j, 6);
  const firstWeek = [
    ...mine.filter((m) => week(m.date)).map((m) => ({ date: m.date, sort: `${m.date} ${m.start_time}`, text: `${m.title}, ${m.start_time}–${m.end_time}` })),
    ...tasks.filter((t) => t.employee_id === joiner.id && t.phase === "onboarding" && week(t.start_date) && t.start_date !== j).map((t) => ({ date: t.start_date, sort: `${t.start_date} 99`, text: t.title })),
  ]
    .sort((a, b) => a.sort.localeCompare(b.sort))
    .map(({ date, text }) => ({ date, text }));
  const manager = person(people.find((e) => e.id === joiner.manager_id));
  const buddy = person(people.find((e) => e.id === joiner.buddy_id));
  return {
    joiner: { ...person(joiner)!, designation: joiner.designation, department: joiner.department, joining_date: j },
    manager,
    buddy,
    hr: person(people.find((e) => e.role === "hr")),
    dayOne: {
      date: j,
      arrival: DAY_ONE.arrival,
      venue: DAY_ONE.venue,
      documents: [...DAY_ONE.documents],
      meetings: mine.filter((m) => m.date === j).sort((a, b) => a.start_time.localeCompare(b.start_time)).map((m) => ({ title: m.title, start: m.start_time, end: m.end_time, location: m.location })),
    },
    firstWeek,
    calls: proposeCalls(joiner, people, meetings, today),
    readyBy: addDays(j, -1),
    sendOn: addDays(j, -5),
    play: rolePlay(joiner.designation, joiner.department),
  };
}

// ------------------------------------------------------------------ manager & buddy calls (the meetings engine)
const weekdayOnOrAfter = (d: string) => {
  let x = d;
  while (isWeekend(x)) x = addDays(x, 1);
  return x;
};
/** Two short video calls before Day 1 — manager 4 days before, buddy 3 days before (weekdays, never before today) —
 *  placed by the meetings engine so nobody is double-booked. */
export function proposeCalls(joiner: Employee, people: Employee[], meetings: Meeting[], today: string): CallSlot[] {
  if (!joiner.joining_date) return [];
  const j = joiner.joining_date;
  const plan: { who: "manager" | "buddy"; e: Employee | undefined; before: number; title: string }[] = [
    { who: "manager", e: people.find((p) => p.id === joiner.manager_id), before: 4, title: "Pre-joining hello" },
    { who: "buddy", e: people.find((p) => p.id === joiner.buddy_id), before: 3, title: "Pre-joining hello" },
  ];
  const fresh: Meeting[] = plan
    .filter((p) => p.e)
    .map((p) => {
      const date = weekdayOnOrAfter([addDays(j, -p.before), today].sort().at(-1)!);
      return {
        id: `mt_${joiner.id.replace(/^emp_/, "")}_prejoin_${p.who}`,
        title: `${p.title} with ${p.e!.name.split(" ")[0]}`,
        kind: p.who === "manager" ? "manager_1on1" : "buddy_coffee",
        joiner_id: joiner.id,
        attendee_ids: [joiner.id, p.e!.id],
        date,
        start_time: "16:00",
        end_time: "16:30",
        location: "Video call",
        link: `Video room ${joiner.id.replace(/^emp_/, "")}-prejoin-${p.who}`,
        status: "scheduled",
        task_id: `${joiner.id}__mgr_buddy_calls`,
        prev_slot: null,
        reschedule_reason: null,
        rescheduled_on: null,
        request: null,
        done_on: null,
        created_on: today,
      } as Meeting;
    });
  const placed = placeWithoutClashes(fresh, meetings, people);
  return placed.map((m, i) => {
    const p = plan.filter((x) => x.e)[i];
    return { who: p.who, person_id: p.e!.id, title: m.title, date: m.date, start: m.start_time, end: m.end_time };
  });
}
/** The approved call slots as meetings (inserted on approval). */
export function callMeetings(joiner: Employee, slots: CallSlot[], today: string): Meeting[] {
  return slots.map(
    (s) =>
      ({
        id: `mt_${joiner.id.replace(/^emp_/, "")}_prejoin_${s.who}`,
        title: s.title,
        kind: s.who === "manager" ? "manager_1on1" : "buddy_coffee",
        joiner_id: joiner.id,
        attendee_ids: [joiner.id, s.person_id],
        date: s.date,
        start_time: s.start,
        end_time: s.end,
        location: "Video call",
        link: `Video room ${joiner.id.replace(/^emp_/, "")}-prejoin-${s.who}`,
        status: "scheduled",
        task_id: `${joiner.id}__mgr_buddy_calls`,
        prev_slot: null,
        reschedule_reason: null,
        rescheduled_on: null,
        request: null,
        done_on: null,
        created_on: today,
      }) as Meeting,
  );
}

// ------------------------------------------------------------------ the rules wording
const d = formatDate;
const list = (xs: string[]) => xs.map((x) => `- ${x}`).join("\n");

export function rulesWelcome(f: PackFacts): string {
  const day1 = f.dayOne.meetings.length ? f.dayOne.meetings.map((m) => `- ${m.start}–${m.end}: ${m.title} (${m.location})`).join("\n") : "- Your manager will walk you through the day";
  return [
    `Subject: Welcome to AceVector, ${f.joiner.first} — your Day-1 plan`,
    "",
    `Hi ${f.joiner.first},`,
    "",
    `We're glad you're joining ${f.joiner.department} as ${f.joiner.designation}. Here is your Day 1 on ${d(f.dayOne.date)}.`,
    "",
    `Arrive at ${f.dayOne.arrival} at ${f.dayOne.venue}.`,
    day1,
    "",
    "Please bring:",
    list(f.dayOne.documents),
    "",
    f.manager ? `Your manager is ${f.manager.name}.` : "",
    f.buddy ? `Your buddy is ${f.buddy.name}: ask them anything, big or small.` : "",
    "",
    f.firstWeek.length ? "Your first week:" : "",
    f.firstWeek.length ? f.firstWeek.map((x) => `- ${d(x.date)}: ${x.text}`).join("\n") : "",
    "",
    "See you soon,",
    f.hr ? `${f.hr.name}, People team` : "The People team",
  ]
    .filter((l, i, a) => !(l === "" && a[i - 1] === ""))
    .join("\n")
    .trim();
}

/** The "short" welcome email (outcome learning's other strategy): Day-1 time, venue, documents, manager and buddy. */
export function rulesWelcomeShort(f: PackFacts): string {
  return [
    `Subject: Welcome to AceVector, ${f.joiner.first} — see you on ${d(f.dayOne.date)}`,
    "",
    `Hi ${f.joiner.first},`,
    "",
    `Welcome to ${f.joiner.department}! On ${d(f.dayOne.date)}, please arrive at ${f.dayOne.arrival} at ${f.dayOne.venue}, and bring: ${f.dayOne.documents.join(", ")}.`,
    [f.manager ? `Your manager is ${f.manager.name}` : "", f.buddy ? `your buddy is ${f.buddy.name}` : ""].filter(Boolean).join(" and ") + (f.manager || f.buddy ? "." : ""),
    "",
    "See you soon,",
    f.hr ? `${f.hr.name}, People team` : "The People team",
  ]
    .filter((l, i, a) => !(l === "" && a[i - 1] === "") && l !== ".")
    .join("\n")
    .trim();
}

export function rulesBrief(f: PackFacts): string {
  return [
    `Manager brief: ${f.joiner.name} joins on ${d(f.joiner.joining_date)}`,
    "",
    `Who: ${f.joiner.name}, ${f.joiner.designation}, ${f.joiner.department}.${f.buddy ? ` Buddy: ${f.buddy.name}.` : ""}`,
    "",
    "First week:",
    f.firstWeek.length ? f.firstWeek.map((x) => `- ${d(x.date)}: ${x.text}`).join("\n") : "- The plan's Day-1 and Week-1 activities",
    "",
    "First projects to prepare:",
    list(f.play.projects),
    "",
    "What to watch for:",
    list(f.play.watch),
  ].join("\n");
}

export function rulesMeasures(f: PackFacts): string {
  return [
    `Success measures for ${f.joiner.name} (${f.joiner.designation})`,
    "",
    "By Day 30:",
    list(f.play.d30),
    "",
    "By Day 60:",
    list(f.play.d60),
    "",
    "By Day 90:",
    list(f.play.d90),
  ].join("\n");
}

/** The bullet lines of a success-measures text (what the KRAs are built from). */
export const measureLines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^[-•*]\s+/.test(l))
    .map((l) => l.replace(/^[-•*]\s+/, ""));

/** 3–5 KRAs, one per KRA area of the role, each measured by a line of the (approved) success measures. */
export function rulesKra(f: PackFacts, measures: string, approved: boolean): string {
  const lines = measureLines(measures);
  const later = [...lines].reverse(); // Day-90 outcomes first: KRAs are about the steady state
  const n = Math.min(5, Math.max(3, f.play.kraAreas.length));
  const items = Array.from({ length: n }, (_, i) => `${i + 1}. ${f.play.kraAreas[i % f.play.kraAreas.length]}: ${later[i % Math.max(1, later.length)] ?? "agreed with the manager"}`);
  return [`KRAs for ${f.joiner.name} (${f.joiner.designation})`, approved ? "Built from the approved success measures." : "Built from the success-measures draft (approve those first).", "", ...items].join("\n");
}

export function rulesCalls(f: PackFacts): string {
  if (!f.calls.length) return "No manager or buddy is set yet, so there is no call to propose.";
  return [`Proposed pre-joining calls for ${f.joiner.name} (video, 30 minutes):`, ...f.calls.map((c) => `- ${c.title}: ${d(c.date)}, ${c.start}–${c.end}`), "", "Approving books them on everyone's calendar (no double-bookings)."].join("\n");
}

export function rulesIt(f: PackFacts): string {
  return [
    `To: IT desk (${DEMO_NOT_SENT})`,
    `Subject: Ready for ${f.joiner.name} by ${d(f.readyBy)}`,
    "",
    `${f.joiner.name} joins ${f.joiner.department} as ${f.joiner.designation} on ${d(f.joiner.joining_date)}. Please have these ready by ${d(f.readyBy)}:`,
    list([...f.play.tools, `A seat at ${f.dayOne.venue.split(" — ")[0]}`, "The joining kit"]),
    "",
    `Prepared for ${d(f.sendOn)}, 5 days before Day 1.`,
  ].join("\n");
}

export function rulesDraft(kind: DraftKind, f: PackFacts, measures = "", measuresApproved = false, welcome: "short" | "detailed" = "detailed"): string {
  switch (kind) {
    case "welcome_email":
      return welcome === "short" ? rulesWelcomeShort(f) : rulesWelcome(f);
    case "manager_brief":
      return rulesBrief(f);
    case "success_measures":
      return rulesMeasures(f);
    case "kra":
      return rulesKra(f, measures || rulesMeasures(f), measuresApproved);
    case "calls":
      return rulesCalls(f);
    case "it_readiness":
      return rulesIt(f);
  }
}

// ------------------------------------------------------------------ the checks every AI draft must pass
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const mmdd = (iso: string) => iso.slice(5, 10);
/** Capitalised words that are never a person's name in these drafts. */
const COMMON = new Set(
  "Day Week Month Subject Hi Hello Dear Welcome We Your You Please Here See Thanks Regards Best Cheers The A An And Our This That To From With By On At In For Of If It Its IT HR Admin Facilities People Team Manager Buddy Brief Who What First Arrive Bring Approve Approving Proposed Prepared Ready KRA KRAs Success Measures Built No Video Pre Joining Week-1 Day-1 AceVector Pravah Bengaluru Reception Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December Jan Feb Mar Apr Jun Jul Aug Sep Oct Nov Dec Mr Ms Dr Original PAN".split(
    " ",
  ),
);
const wordsOf = (s: string) => s.match(/[A-Z][a-zA-Z'-]+/g) ?? [];

export interface DraftCheck {
  ok: boolean;
  reason?: string;
}

/** An AI draft is used only if every name, date and time in it comes from the facts, and it has the right shape. */
export function checkDraft(kind: DraftKind, text: string, f: PackFacts, directory: Pick<Employee, "name">[]): DraftCheck {
  const t = text.trim();
  if (t.length < 40) return { ok: false, reason: "Too short" };
  if (t.length > 3000) return { ok: false, reason: "Too long" };
  if (/https?:\/\/|www\./i.test(t)) return { ok: false, reason: "Contains a link" };
  const people = [f.joiner, f.manager, f.buddy, f.hr].filter((p): p is PackPerson => !!p);
  const allowedNames = new Set(people.flatMap((p) => p.name.split(" ")));
  // Someone from the directory who isn't part of this joiner's pack.
  for (const e of directory)
    for (const part of e.name.split(" "))
      if (part.length > 2 && !allowedNames.has(part) && new RegExp(`\\b${part}\\b`).test(t)) return { ok: false, reason: `Mentions ${part}, who isn't part of this joiner's pack` };
  // A name after a greeting, a sign-off, "with", "meet", "buddy"…: must be a word that appears in the facts.
  const factWords = new Set([...allowedNames, ...wordsOf(JSON.stringify(f)), ...COMMON]);
  const named = /(?:\b(?:Hi|Hello|Dear|Regards|Thanks|Cheers|with|meet|Meet|by|from|buddy|manager|partner)[,:]?\s+)([A-Z][a-z]+)/g;
  for (const m of t.matchAll(named)) if (!factWords.has(m[1])) return { ok: false, reason: `Mentions "${m[1]}", a name that isn't in the data` };
  // Dates: day + month in either order, or ISO.
  const dates = new Set([f.joiner.joining_date, f.dayOne.date, f.readyBy, f.sendOn, ...f.firstWeek.map((x) => x.date), ...f.calls.map((c) => c.date)].map(mmdd));
  const seen: string[] = [];
  for (const m of t.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/gi)) seen.push(`${String(MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`);
  for (const m of t.matchAll(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})\b(?![:.]\d)/gi)) seen.push(`${String(MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`);
  for (const m of t.matchAll(/\b\d{4}-(\d{2})-(\d{2})\b/g)) seen.push(`${m[1]}-${m[2]}`);
  const badDate = seen.find((x) => !dates.has(x));
  if (badDate) return { ok: false, reason: `Has a date (${badDate}) that isn't in the plan` };
  // Times: 09:30, 9.30, 4 pm.
  const times = new Set([f.dayOne.arrival, ...f.dayOne.meetings.flatMap((m) => [m.start, m.end]), ...f.calls.flatMap((c) => [c.start, c.end]), ...f.firstWeek.flatMap((x) => x.text.match(/\d{2}:\d{2}/g) ?? [])]);
  const norm = (h: number, m: number, ap?: string) => {
    const hh = ap?.toLowerCase() === "pm" && h < 12 ? h + 12 : ap?.toLowerCase() === "am" && h === 12 ? 0 : h;
    return `${String(hh).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  };
  for (const m of t.matchAll(/\b(\d{1,2})[:.](\d{2})\s*(am|pm)?\b/gi)) if (!times.has(norm(+m[1], +m[2], m[3]))) return { ok: false, reason: `Has a time (${m[0]}) that isn't in the plan` };
  for (const m of t.matchAll(/\b(\d{1,2})\s*(am|pm)\b/gi)) if (!times.has(norm(+m[1], 0, m[2]))) return { ok: false, reason: `Has a time (${m[0]}) that isn't in the plan` };
  // Shape per kind.
  if (kind === "welcome_email" && !t.includes(f.joiner.first)) return { ok: false, reason: "Doesn't greet the joiner by name" };
  if (kind === "manager_brief" && !t.includes(f.joiner.designation)) return { ok: false, reason: "Doesn't say the joiner's role" };
  if (kind === "success_measures" && !(/\b30\b/.test(t) && /\b60\b/.test(t) && /\b90\b/.test(t))) return { ok: false, reason: "Needs Day-30, Day-60 and Day-90 outcomes" };
  if (kind === "kra") {
    const n = t.split("\n").filter((l) => /^\s*\d+[.)]\s+\S/.test(l)).length;
    if (n < 3 || n > 5) return { ok: false, reason: `Needs 3–5 numbered KRAs (has ${n})` };
  }
  if (kind === "it_readiness" && !t.includes(DEMO_NOT_SENT)) return { ok: false, reason: `Must say "${DEMO_NOT_SENT}"` };
  return { ok: true };
}

// ------------------------------------------------------------------ the LLM prompt
export const PACK_SYSTEM_PROMPT = [
  "You write AceVector's pre-joining pack for one new joiner, from the FACTS only.",
  "Rules: use only the people, dates, times, places, documents, projects and outcomes in FACTS. Never invent a name, date, time, link, number of people or policy.",
  "Write dates like '4 Jan' and times like '09:30', exactly as in FACTS. Plain text, short lines, '- ' for bullets. No markdown headings, no links.",
  "Keep each draft under 250 words. Warm, clear, specific.",
  'Reply with JSON only: {"welcome_email": "...", "manager_brief": "...", "success_measures": "...", "kra": "...", "it_readiness": "..."} with only the keys asked for.',
  "welcome_email: to the joiner, greet them by first name; their Day-1 time, venue, Day-1 meetings, documents to bring, manager and buddy names, a first-week outline; signed by the HR person.",
  "manager_brief: to the manager, one page: who is joining (name, role, department, joining date), the first-week plan, the first projects to prepare, what to watch for.",
  "success_measures: measurable outcomes 'By Day 30', 'By Day 60', 'By Day 90' as bullets, from the role's outcomes in FACTS.",
  "kra: 3 to 5 numbered KRAs ('1. Area: measure'), built from MEASURES.",
  `it_readiness: to the IT desk, first line 'To: IT desk (${DEMO_NOT_SENT})'; what to have ready (the tools in FACTS, a seat, the joining kit) and by when.`,
].join("\n");

export const SHORT_WELCOME_NOTE = "welcome_email style: SHORT — under 90 words: greeting, Day-1 date, arrival time and venue, documents to bring, manager and buddy names, sign-off. No first-week outline.";
export function packUserMessage(kinds: DraftKind[], f: PackFacts, measures: string, welcome: "short" | "detailed" = "detailed"): string {
  const facts = {
    joiner: { name: f.joiner.name, first_name: f.joiner.first, role: f.joiner.designation, department: f.joiner.department, joining_date: d(f.joiner.joining_date) },
    manager: f.manager?.name ?? null,
    buddy: f.buddy?.name ?? null,
    hr: f.hr?.name ?? null,
    day_one: { date: d(f.dayOne.date), arrival: f.dayOne.arrival, venue: f.dayOne.venue, documents: f.dayOne.documents, meetings: f.dayOne.meetings },
    first_week: f.firstWeek.map((x) => `${d(x.date)}: ${x.text}`),
    first_projects: f.play.projects,
    watch_for: f.play.watch,
    outcomes: { day_30: f.play.d30, day_60: f.play.d60, day_90: f.play.d90 },
    kra_areas: f.play.kraAreas,
    it_tools: f.play.tools,
    it_ready_by: d(f.readyBy),
  };
  return `Write: ${kinds.join(", ")}${welcome === "short" && kinds.includes("welcome_email") ? `\n${SHORT_WELCOME_NOTE}` : ""}\n\nFACTS:\n${JSON.stringify(facts, null, 1)}\n\nMEASURES:\n${measures}`;
}
