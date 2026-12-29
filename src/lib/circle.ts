// Joiner Circle — pure rules, shared by server and UI. Opt-in only (off by default), area level only (never an
// address), no location tracking. Posts are screened by the Helpdesk with the SAME rules as anonymous questions
// (src/lib/anon.ts, src/lib/triage.ts): harassment / POSH / safety → hidden + Internal Committee route; spam or abuse →
// held. Address-like text and phone numbers are refused before anything is stored.
import { isSafetyQuestion, recurringQuestions, type RecurringQuestion } from "./anon";
import { AREAS, areaById } from "./arrival";
import { addDays } from "./dates";
import { isAbusive, isSpam, topicLabel, topicOf } from "./triage";
import type { DocumentRow, Employee } from "./types";

export const CIRCLE = {
  /** Flat/PG posts disappear this many days after they're posted. */
  FLAT_DAYS: 14,
  /** Per person per (simulated) day. */
  POSTS_PER_DAY: 5,
  INTROS_PER_DAY: 5,
  REPORTS_PER_DAY: 10,
  /** One report hides a post until HR looks at it. */
  REPORTS_TO_HIDE: 1,
  MAX_INTERESTS: 5,
  /** Distinct joiners asking the same thing before it shows in Content gaps. */
  RECURRING_MIN_PEOPLE: 2,
  /** Placeholder — in real life the company's Slack or Google Chat channel for the cohort. */
  CHANNEL_URL: "https://chat.example.com/pravah-cohort",
} as const;

export const COMMUTE_MODES = ["metro", "bus", "office_cab", "auto_cab", "two_wheeler", "car", "walk_cycle"] as const;
export type CommuteMode = (typeof COMMUTE_MODES)[number];
export const COMMUTE_LABEL: Record<CommuteMode, string> = {
  metro: "Metro",
  bus: "Bus",
  office_cab: "Office cab",
  auto_cab: "Auto / cab",
  two_wheeler: "Two-wheeler",
  car: "Car",
  walk_cycle: "Walk / cycle",
};
export const INTEREST_SUGGESTIONS = ["Cricket", "Football", "Badminton", "Running", "Gym", "Board games", "Books", "Music", "Movies", "Cooking", "Trekking", "Photography", "Gaming"];

export interface CircleProfile {
  employee_id: string;
  opted_in: boolean;
  /** An area from the relocation guide… */
  area_id: string | null;
  /** …or free text (area level only, checked by looksLikeAddress). */
  area_text: string | null;
  commute_mode: CommuteMode | null;
  hometown: string | null;
  interests: string[];
  updated_on: string;
}
export const emptyProfile = (employeeId: string, today: string): CircleProfile => ({ employee_id: employeeId, opted_in: false, area_id: null, area_text: null, commute_mode: null, hometown: null, interests: [], updated_on: today });

export type IntroStatus = "pending" | "accepted" | "ignored";
export interface CircleIntro {
  id: string;
  from_id: string;
  to_id: string;
  reason: string;
  status: IntroStatus;
  created_on: string;
  decided_on: string | null;
}

export type PostKind = "flat" | "thread" | "reply";
export type PostStatus = "visible" | "hidden" | "held" | "ic_routed";
export interface CirclePost {
  id: string;
  kind: PostKind;
  cohort: string | null;
  parent_id: string | null;
  author_id: string;
  title: string | null;
  body: string;
  created_on: string;
  expires_on: string | null;
  status: PostStatus;
  /** The Helpdesk's rules decision: shown / safety / spam / abuse. */
  screen: string;
  hidden_by: string | null;
  hidden_reason: string | null;
  reports: number;
  board_queue: string[];
}

// ------------------------------------------------------------------ privacy: area level only
const ADDRESS_PATTERNS: RegExp[] = [
  /\b(flat|house|h\.?\s?no|plot|apt|apartment|door|unit|room|villa|shop)\s*(no\.?|number|#)?\s*[:#-]?\s*\d+[a-z]?\b/i, // flat 402, house no. 12, h.no 7
  /#\s?\d+/, // #12
  /\b\d{6}\b/, // PIN code
  /\b\d+[a-z]?(\/\d+)?\s*,?\s*(street|st\.|road|rd\.?|lane|ln\.?|marg|gali|cross|main|avenue)\b/i, // 12 MG Road, 5th cross
  /\b\d{1,4}[A-Za-z]?,?\s+(?:[A-Z][\w.]*\s+){1,3}(?:[Rr]oad|Rd|[Ss]treet|St|[Mm]arg|[Ll]ane|[Nn]agar|[Ee]nclave|[Cc]olony)\b/, // 12 MG Road (house number + named road)
  /\b(tower|block|wing)\s*[a-z0-9]{1,3}\s*[,-]?\s*\d{2,4}\b/i, // Tower B 1203
  /\b\d+(st|nd|rd|th)\s+floor\b/i, // 2nd floor
  /(\+91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/, // mobile number
  /\b[\w.+-]+@[\w-]+\.[\w.]+\b/, // email address
];
export const ADDRESS_TEXT = "That looks like an address, a phone number or an email. Share the area only (e.g. “near MG Road”) and swap contact details after an intro is accepted.";
export function looksLikeAddress(text: string): boolean {
  return ADDRESS_PATTERNS.some((p) => p.test(text));
}

// ------------------------------------------------------------------ screening (same rules as anonymous questions)
export type Screen = { status: PostStatus; screen: "shown" | "safety" | "spam" | "abuse"; line: string };
/** Role only — never a name or an id — goes on the Helpdesk's board line. */
export function screenPost(text: string): Screen {
  if (isSafetyQuestion(text)) return { status: "ic_routed", screen: "safety", line: "Helpdesk: a Circle post about harassment or safety was hidden and routed to the Internal Committee" };
  if (isSpam(text)) return { status: "held", screen: "spam", line: "Helpdesk: a Circle post was held — looks like spam" };
  if (isAbusive(text)) return { status: "held", screen: "abuse", line: "Helpdesk: a Circle post was held — abusive language" };
  return { status: "visible", screen: "shown", line: "Helpdesk: screened a Circle post — shown" };
}
export const REPORT_LINE = "Helpdesk: a Circle post was hidden after a report — waiting for HR";

// ------------------------------------------------------------------ cohorts: joining quarter
export function cohortOf(joiningDate: string | null | undefined): string | null {
  if (!joiningDate) return null;
  const [y, m] = joiningDate.split("-").map(Number);
  return `${y}-Q${Math.ceil(m / 3)}`;
}
export function cohortLabel(cohort: string): string {
  const [y, q] = cohort.split("-Q").map(Number);
  const months = [["Jan", "Mar"], ["Apr", "Jun"], ["Jul", "Sep"], ["Oct", "Dec"]][q - 1];
  return `${months[0]}–${months[1]} ${y} joiners`;
}

// ------------------------------------------------------------------ visibility
/** Shown on the board / in a thread as of `today`: visible, already posted, and (flat posts) not expired. */
export function isLive(p: Pick<CirclePost, "status" | "created_on" | "expires_on">, today: string): boolean {
  return p.status === "visible" && p.created_on <= today && (!p.expires_on || today <= p.expires_on);
}
export const flatExpiry = (today: string) => addDays(today, CIRCLE.FLAT_DAYS);

// ------------------------------------------------------------------ commute buddies
export const areaKey = (p: Pick<CircleProfile, "area_id" | "area_text">) => p.area_id ?? (p.area_text ? p.area_text.trim().toLowerCase().replace(/\s+/g, " ") : null);
export const areaName = (p: Pick<CircleProfile, "area_id" | "area_text">) => (p.area_id ? (areaById(p.area_id)?.name ?? p.area_id) : p.area_text);
/** Metro lines near a guide area, e.g. "Sikanderpur (Yellow Line + Rapid Metro)" → ["Yellow Line", "Rapid Metro"]. */
export function metroLines(areaId: string | null): string[] {
  const a = areaId ? areaById(areaId) : null;
  const m = a?.nearestMetro.match(/\(([^)]+)\)/);
  return m ? m[1].split("+").map((x) => x.trim()) : [];
}

/** Why two profiles match, or null. Same area first; else both take the metro on a shared line (same route). */
export function matchReason(a: CircleProfile, b: CircleProfile): string | null {
  const ka = areaKey(a);
  if (ka && ka === areaKey(b)) return `Same area: ${areaName(a)}`;
  if (a.commute_mode === "metro" && b.commute_mode === "metro") {
    const shared = metroLines(a.area_id).find((l) => metroLines(b.area_id).includes(l));
    if (shared) return `Same route: ${shared} metro`;
  }
  return null;
}

export interface BuddySuggestion {
  employee: Pick<Employee, "id" | "name" | "department">;
  reason: string;
  /** What they chose to share (opted in). */
  profile: Pick<CircleProfile, "commute_mode" | "hometown" | "interests"> & { area: string | null };
  intro: CircleIntro | null;
}

/**
 * Suggestions for `me`: ONLY when both sides opted in, and only other active joiners who match on area or route.
 * Someone who hides their profile disappears from everyone's suggestions at once.
 */
export function buddySuggestions(meId: string, profiles: CircleProfile[], joiners: Pick<Employee, "id" | "name" | "department">[], intros: CircleIntro[]): BuddySuggestion[] {
  const mine = profiles.find((p) => p.employee_id === meId);
  if (!mine?.opted_in) return [];
  const out: BuddySuggestion[] = [];
  for (const j of joiners) {
    if (j.id === meId) continue;
    const theirs = profiles.find((p) => p.employee_id === j.id);
    if (!theirs?.opted_in) continue;
    const reason = matchReason(mine, theirs);
    if (!reason) continue;
    const intro = intros.find((i) => (i.from_id === meId && i.to_id === j.id) || (i.from_id === j.id && i.to_id === meId)) ?? null;
    out.push({ employee: { id: j.id, name: j.name, department: j.department }, reason, profile: { area: areaName(theirs), commute_mode: theirs.commute_mode, hometown: theirs.hometown, interests: theirs.interests }, intro });
  }
  return out.sort((x, y) => Number(y.reason.startsWith("Same area")) - Number(x.reason.startsWith("Same area")) || x.employee.name.localeCompare(y.employee.name));
}

// ------------------------------------------------------------------ profile checks
export function profileProblem(p: Pick<CircleProfile, "area_id" | "area_text" | "hometown" | "interests">): string | null {
  if (p.area_id && !AREAS.some((a) => a.id === p.area_id)) return "Pick an area from the list, or type one";
  if (p.area_id && p.area_text) return "Pick an area from the list or type one — not both";
  for (const t of [p.area_text, p.hometown, ...p.interests]) if (t && looksLikeAddress(t)) return ADDRESS_TEXT;
  if (p.interests.length > CIRCLE.MAX_INTERESTS) return `Up to ${CIRCLE.MAX_INTERESTS} interests`;
  if (p.interests.some((i) => i.trim().length < 2 || i.length > 30)) return "Each interest is 2–30 characters";
  return null;
}

// ------------------------------------------------------------------ the AI loop: recurring thread questions → Content gaps
export interface CircleRecurring extends RecurringQuestion {
  people: number;
  topic: string;
  line: string;
}
/** Questions asked in cohort threads (and replies), grouped like anonymous questions; counted by distinct joiners. */
export function recurringCircleQuestions(posts: CirclePost[], docs: DocumentRow[], today: string): CircleRecurring[] {
  const asks = posts.filter((p) => (p.kind === "thread" || p.kind === "reply") && p.status === "visible" && p.created_on <= today && p.body.includes("?"));
  const byId = new Map(asks.map((p) => [p.id, p]));
  return recurringQuestions(
    asks.map((p) => ({ id: p.id, question: `${p.title ?? ""} ${p.body}`.trim(), status: "pending" as const, me_too: 1, created_at: p.created_on })),
    docs,
  )
    .map((g) => {
      const people = new Set(g.ids.map((id) => byId.get(id)!.author_id)).size;
      // Label: a thread title in the group if there is one (it names the topic), else the shortest question.
      const titled = g.ids.map((id) => byId.get(id)!).find((p) => p.title);
      const sample = titled?.title ?? [...g.ids.map((id) => byId.get(id)!.body)].sort((x, y) => x.length - y.length)[0];
      const topic = topicLabel(topicOf(g.ids.map((id) => byId.get(id)!.body).join(" ")));
      return { ...g, sample, people, topic, line: `${people} joiners asked about “${sample.length > 80 ? `${sample.slice(0, 77)}…` : sample}” in cohort threads` };
    })
    .filter((g) => g.people >= CIRCLE.RECURRING_MIN_PEOPLE)
    .sort((a, b) => b.people - a.people);
}
