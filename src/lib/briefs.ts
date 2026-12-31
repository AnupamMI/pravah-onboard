// Morning briefs by role and the skip-level talking points: built by RULES from the data (every name and number),
// then optionally polished by the AI. The polish is used only if it keeps the same items and every number and name
// in it comes from the rules wording (checkPolish); otherwise the rules wording is shown. Pure: no store, no LLM.
import { skipLevelOf } from "@/data/skipLevel";
import { addDays, diffDays, formatDate } from "@/lib/dates";
import { BAND_LABEL, computeHealth, type Health } from "@/lib/health";
import { daysOverdue, expectedProgress, isOverdue, progress } from "@/lib/rules";
import type { Employee, Feedback, Meeting, Nudge, Pulse, QuizAttemptSummary, Task } from "@/lib/types";

export interface BriefSection {
  title: string;
  items: string[];
}
export interface Brief {
  kind: "morning" | "skip_level";
  role: "joiner" | "manager" | "hr" | "skip_level";
  to: string;
  subject: string;
  greeting: string;
  sections: BriefSection[];
  closing: string;
}

export interface BriefData {
  today: string;
  employees: Employee[];
  tasks: Task[];
  feedback: Feedback[];
  nudges: Nudge[];
  meetings: Meeting[];
  pulses: Pulse[];
  attempts: QuizAttemptSummary[];
  /** Pre-joining pack drafts waiting for a decision: joiner id per draft. */
  drafts?: { joiner_id: string; kind: string; status: string; content?: string }[];
}

const first = (name: string) => name.split(" ")[0];
const joinersOf = (d: BriefData) => d.employees.filter((e) => e.role === "joiner");
const tasksOf = (d: BriefData, id: string) => d.tasks.filter((t) => t.employee_id === id && t.origin !== "exit");
export const healthOf = (d: BriefData, j: Employee): Health =>
  computeHealth(j, tasksOf(d, j.id), d.feedback.filter((f) => f.employee_id === j.id), d.today, d.attempts.filter((a) => a.employee_id === j.id), d.pulses.filter((p) => p.employee_id === j.id));
const topSignal = (h: Health) => h.signals.filter((s) => s.key !== "floor")[0] ?? null;
const open = (t: Task) => t.status !== "completed" && t.status !== "not_needed";
const when = (t: Task, today: string) => {
  const late = daysOverdue(t, today);
  if (late) return `${late} day${late === 1 ? "" : "s"} overdue`;
  if (t.due_date === today) return "due today";
  return `due ${formatDate(t.due_date)}`;
};
/** Overdue first (oldest first), then the soonest due; mandatory work before optional on the same day. */
const byPriority = (today: string) => (a: Task, b: Task) =>
  Number(isOverdue(b, today)) - Number(isOverdue(a, today)) || a.due_date.localeCompare(b.due_date) || Number(b.mandatory) - Number(a.mandatory) || a.title.localeCompare(b.title);
const meetingsToday = (d: BriefData, personId: string) =>
  d.meetings.filter((m) => m.date === d.today && m.status !== "cancelled" && (m.attendee_ids ?? []).includes(personId)).sort((a, b) => a.start_time.localeCompare(b.start_time));

// ------------------------------------------------------------------ morning briefs
/** Joiner: "your 2 things today" (+ today's meetings). */
export function joinerBrief(d: BriefData, me: Employee): Brief {
  const mine = tasksOf(d, me.id).filter(open).filter((t) => t.start_date <= addDays(d.today, 7)).sort(byPriority(d.today));
  const two = mine.slice(0, 2).map((t) => `${t.title}: ${when(t, d.today)}`);
  const meet = meetingsToday(d, me.id).map((m) => `${m.start_time.slice(0, 5)}–${m.end_time.slice(0, 5)}: ${m.title}`);
  return {
    kind: "morning",
    role: "joiner",
    to: me.name,
    subject: `Your 2 things today — ${formatDate(d.today)}`,
    greeting: `Good morning, ${first(me.name)}.`,
    sections: [
      { title: "Your 2 things today", items: two.length ? two : ["Nothing is due this week: a good day to get ahead on your plan."] },
      ...(meet.length ? [{ title: "Today's meetings", items: meet }] : []),
      { title: "Where you are", items: [`${progress(tasksOf(d, me.id))}% of your onboarding plan done.`] },
    ],
    closing: "Have a good day.",
  };
}

/** Manager: decisions waiting, joiners who need you. */
export function managerBrief(d: BriefData, me: Employee): Brief {
  const team = joinersOf(d).filter((j) => j.manager_id === me.id);
  const ids = new Set(team.map((j) => j.id));
  const waiting = d.nudges.filter((n) => n.status === "proposed" && ids.has(n.employee_id));
  const drafts = (d.drafts ?? []).filter((x) => ids.has(x.joiner_id) && (x.status === "draft" || x.status === "edited"));
  const decisions = [
    ...(waiting.length ? [`${waiting.length} proposal${waiting.length === 1 ? "" : "s"} in your approval queue, e.g. ${waiting[0].summary}`] : []),
    ...(drafts.length ? [`${drafts.length} pre-joining draft${drafts.length === 1 ? "" : "s"} to review`] : []),
  ];
  const need = team
    .map((j) => ({ j, h: healthOf(d, j) }))
    .filter((x) => x.h.band !== "on_track")
    .sort((a, b) => a.h.score - b.h.score)
    .map(({ j, h }) => `${j.name}: ${BAND_LABEL[h.band]} (health ${h.score})${topSignal(h) ? ` — ${topSignal(h)!.label.toLowerCase()}` : ""}`);
  const owed = d.tasks.filter((t) => ids.has(t.employee_id) && t.owner_id === me.id && isOverdue(t, d.today)).sort(byPriority(d.today));
  const owedItems = owed.slice(0, 3).map((t) => `${t.title} for ${first(d.employees.find((e) => e.id === t.employee_id)?.name ?? "your joiner")}: ${when(t, d.today)}`);
  return {
    kind: "morning",
    role: "manager",
    to: me.name,
    subject: `Decisions waiting and joiners who need you — ${formatDate(d.today)}`,
    greeting: `Good morning, ${first(me.name)}.`,
    sections: [
      { title: "Decisions waiting", items: decisions.length ? decisions : ["Nothing waiting for you."] },
      { title: "Joiners who need you", items: need.length ? need : [`All ${team.length} of your joiners are on track.`] },
      ...(owedItems.length ? [{ title: "You owe", items: owedItems }] : []),
    ],
    closing: "Open your dashboard to decide.",
  };
}

/** HR: the week in onboarding — risks, bottlenecks, wins. */
export function hrBrief(d: BriefData, me: Employee): Brief {
  const joiners = joinersOf(d).filter((j) => j.joining_date);
  const scored = joiners.map((j) => ({ j, h: healthOf(d, j) }));
  const risks = scored
    .filter((x) => x.h.band !== "on_track")
    .sort((a, b) => a.h.score - b.h.score)
    .map(({ j, h }) => `${j.name}: ${BAND_LABEL[h.band]} (health ${h.score})${topSignal(h) ? ` — ${topSignal(h)!.label.toLowerCase()}` : ""}`);
  const overdue = d.tasks.filter((t) => t.origin !== "exit" && joiners.some((j) => j.id === t.employee_id) && isOverdue(t, d.today));
  const byOwner = new Map<string, number>();
  for (const t of overdue) byOwner.set(t.owner_id ?? "", (byOwner.get(t.owner_id ?? "") ?? 0) + 1);
  const bottlenecks = [...byOwner.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([id, n]) => `${d.employees.find((e) => e.id === id)?.name ?? "Unassigned"}: ${n} overdue task${n === 1 ? "" : "s"}`);
  const from = addDays(d.today, -6);
  const done = d.tasks.filter((t) => t.status === "completed" && t.completed_at && t.completed_at.slice(0, 10) >= from && t.completed_at.slice(0, 10) <= d.today && joiners.some((j) => j.id === t.employee_id));
  const passed = d.attempts.filter((a) => a.passed && a.on_date >= from && a.on_date <= d.today);
  const onTrack = scored.filter((x) => x.h.band === "on_track").length;
  const wins = [`${onTrack} of ${joiners.length} joiners on track`, `${done.length} task${done.length === 1 ? "" : "s"} completed in the last 7 days`, ...(passed.length ? [`${passed.length} knowledge check${passed.length === 1 ? "" : "s"} passed`] : [])];
  return {
    kind: "morning",
    role: "hr",
    to: me.name,
    subject: `The week in onboarding — ${formatDate(d.today)}`,
    greeting: `Good morning, ${first(me.name)}.`,
    sections: [
      { title: "Risks", items: risks.length ? risks : ["No joiner needs support right now."] },
      { title: "Bottlenecks", items: bottlenecks.length ? bottlenecks : ["Nothing overdue."] },
      { title: "Wins", items: wins },
    ],
    closing: "Every number above comes from the live data.",
  };
}

export function morningBrief(d: BriefData, me: Employee): Brief | null {
  if (me.role === "joiner") return joinerBrief(d, me);
  if (me.role === "manager") return managerBrief(d, me);
  if (me.role === "hr") return hrBrief(d, me);
  return null;
}

// ------------------------------------------------------------------ skip-level talking points (Day 45)
export const SKIP_LEVEL_DAY = 45;
export const SKIP_LEVEL_JOINER_NOTE = "Your skip-level conversation is being prepared";

/** The one-page brief for the skip-level manager: progress, KRAs, check results, survey themes, manager feedback, and 4–5 questions. */
export function skipLevelBrief(d: BriefData, joiner: Employee): Brief {
  const tasks = tasksOf(d, joiner.id);
  const skip = d.employees.find((e) => e.id === skipLevelOf(joiner));
  const mgr = d.employees.find((e) => e.id === joiner.manager_id);
  const day = joiner.joining_date ? diffDays(joiner.joining_date, d.today) : 0; // Day 0 = the joining date
  // The plan's own date for the conversation (its skip-level activity), else Day 45 counted from the joining date (Day 0).
  const meetOn = tasks.find((t) => t.id.endsWith("__skip_level"))?.due_date ?? (joiner.joining_date ? addDays(joiner.joining_date, SKIP_LEVEL_DAY) : null);
  const h = healthOf(d, joiner);
  const kraDraft = (d.drafts ?? []).find((x) => x.joiner_id === joiner.id && x.kind === "kra" && (x.status === "approved" || x.status === "sent"));
  const kras = kraDraft?.content
    ? kraDraft.content.split("\n").filter((l) => /^\s*\d+[.)]\s+\S/.test(l)).map((l) => l.replace(/^\s*\d+[.)]\s+/, "").trim()).slice(0, 5)
    : [];
  const kraTask = tasks.find((t) => t.id.endsWith("__kra"));
  const checks = d.attempts.filter((a) => a.employee_id === joiner.id && a.score !== null);
  const passedChecks = new Set(checks.filter((a) => a.passed).map((a) => a.task_id));
  const failed = checks.filter((a) => !a.passed).length;
  const surveys = d.feedback.filter((f) => f.employee_id === joiner.id && (f.kind === "day30_survey" || f.kind === "week1_checkin" || f.kind === "day60_survey"));
  const pulses = d.pulses.filter((p) => p.employee_id === joiner.id).sort((a, b) => a.week_start.localeCompare(b.week_start));
  const blockers = pulses.map((p) => p.blocker).filter((b): b is string => !!b && b.trim().length > 0);
  const notes = d.feedback.filter((f) => f.employee_id === joiner.id && f.kind === "manager_note").sort((a, b) => b.created_at.localeCompare(a.created_at));
  const survey30 = surveys.find((s) => s.kind === "day30_survey");
  const items = {
    progress: [
      `${progress(tasks)}% of the plan done (expected by now: ${expectedProgress(tasks, d.today)}%), Day ${day} of 90.`,
      `Health ${h.score}: ${BAND_LABEL[h.band]}${topSignal(h) ? ` — ${topSignal(h)!.label.toLowerCase()}` : ""}.`,
    ],
    kras: kras.length ? kras : [kraTask?.status === "completed" ? "KRAs agreed (see the plan)." : "KRAs not agreed yet."],
    checks: [`${passedChecks.size} knowledge check${passedChecks.size === 1 ? "" : "s"} passed${failed ? `, ${failed} failed attempt${failed === 1 ? "" : "s"} on the way` : ""}.`],
    surveys: [
      ...(survey30 ? [`30-day survey: ${survey30.rating ?? "–"}/5${survey30.text ? ` — “${survey30.text.slice(0, 140)}”` : ""}`] : ["30-day survey not in yet."]),
      ...(pulses.length ? [`Weekly pulse: latest ${pulses[pulses.length - 1].score}/5 over ${pulses.length} week${pulses.length === 1 ? "" : "s"}.`] : []),
      ...(blockers.length ? [`Blockers raised: ${blockers.slice(-2).map((b) => `“${b.slice(0, 80)}”`).join("; ")}`] : []),
    ],
    feedback: notes.length ? notes.slice(0, 2).map((n) => `${mgr ? first(mgr.name) : "Manager"}: “${n.text.slice(0, 160)}”`) : ["No manager notes yet."],
  };
  const role = joiner.designation;
  const questions = [
    `What has been the most useful part of your first ${day} days as ${role}?`,
    kras.length ? `Your first KRA is “${kras[0].slice(0, 60)}”: what would help you get there by Day 90?` : "Is it clear what success looks like for you by Day 90?",
    "Where would you like to grow in the next 6 months, and what would help?",
    blockers.length || h.band !== "on_track" ? "What is slowing you down right now that your manager or I could remove?" : "Is there anything you'd change about how the team works?",
    "Is the role what you expected when you joined? What's different?",
  ];
  return {
    kind: "skip_level",
    role: "skip_level",
    to: skip?.name ?? "Skip-level manager",
    subject: `Skip-level talking points: ${joiner.name}${meetOn ? ` — Day ${SKIP_LEVEL_DAY} (${formatDate(meetOn)})` : ""}`,
    greeting: `${joiner.name}, ${role} in ${joiner.department}${mgr ? `, reports to ${mgr.name}` : ""}.`,
    sections: [
      { title: "Progress", items: items.progress },
      { title: "KRAs", items: items.kras },
      { title: "Check results", items: items.checks },
      { title: "Survey themes", items: items.surveys },
      { title: "Manager feedback", items: items.feedback },
      { title: "Suggested questions", items: questions },
    ],
    closing: "Two-way: ask, then listen. Only you and HR can see this page.",
  };
}

// ------------------------------------------------------------------ the AI polish and its check
export const POLISH_SYSTEM_PROMPT = [
  "You polish the wording of a short work brief. You get JSON: {sections:[{title, items:[...]}]}.",
  "Rewrite each item so it reads naturally and warmly, in at most 30 words. Keep every name and every number exactly as written; never add a name, number, date or fact.",
  "Keep the same sections, in the same order, with the same number of items. Do not merge or split items. Plain text, no markdown.",
  'Reply with JSON only: {"sections":[{"title":"...","items":["..."]}]}.',
].join("\n");

const numbers = (s: string) => new Set(s.match(/\d+(?:[.,]\d+)?/g) ?? []);
/** Capitalised words that are part of a directory name (first or last). */
const nameParts = (s: string, directory: Pick<Employee, "name">[]) => {
  const parts = new Set(directory.flatMap((e) => e.name.split(" ")).filter((p) => p.length > 2));
  return new Set((s.match(/[A-Z][a-zA-Z'-]+/g) ?? []).filter((w) => parts.has(w)));
};

/** The polish is used only if it keeps the shape, and each item's numbers and names are the rules item's. */
export function checkPolish(original: BriefSection[], polished: unknown, directory: Pick<Employee, "name">[]): { ok: true; sections: BriefSection[] } | { ok: false; reason: string } {
  const p = (polished as { sections?: unknown })?.sections;
  if (!Array.isArray(p) || p.length !== original.length) return { ok: false, reason: "Different sections" };
  const out: BriefSection[] = [];
  for (let i = 0; i < original.length; i++) {
    const s = p[i] as { items?: unknown };
    if (!Array.isArray(s?.items) || s.items.length !== original[i].items.length) return { ok: false, reason: `Different items in “${original[i].title}”` };
    const items: string[] = [];
    for (let k = 0; k < s.items.length; k++) {
      const text = typeof s.items[k] === "string" ? (s.items[k] as string).trim() : "";
      const src = original[i].items[k];
      if (text.length < 3 || text.length > Math.max(220, src.length * 2)) return { ok: false, reason: `Item length in “${original[i].title}”` };
      if (/https?:\/\/|www\./i.test(text)) return { ok: false, reason: "Contains a link" };
      const srcNums = numbers(src);
      const bad = [...numbers(text)].find((n) => !srcNums.has(n));
      if (bad) return { ok: false, reason: `Number ${bad} isn't in the data` };
      const missing = [...srcNums].find((n) => !numbers(text).has(n));
      if (missing) return { ok: false, reason: `Dropped the number ${missing}` };
      const srcNames = nameParts(src, directory);
      const extra = [...nameParts(text, directory)].find((n) => !srcNames.has(n));
      if (extra) return { ok: false, reason: `Mentions ${extra}, who isn't in that item` };
      items.push(text);
    }
    out.push({ title: original[i].title, items });
  }
  return { ok: true, sections: out };
}

/** The brief as plain text (the email body). */
export function briefText(b: Brief): string {
  return [b.greeting, "", ...b.sections.flatMap((s) => [s.title, ...s.items.map((i) => `- ${i}`), ""]), b.closing].join("\n").trim();
}
