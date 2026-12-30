// The assistant's tools: typed (zod), role-scoped, and checked HERE, on the server, on every call.
// The LLM is only ever offered the tools of the asking person's role, and even if it asks for another one,
// runTool refuses it. All numbers come from the rules (progress, health, overdue); tools never estimate.
import { z } from "zod";
import { whoNeedsAttention } from "../attention";
import { diffDays, formatDate } from "../dates";
import { groundQuestion } from "../docs/grounding";
import { HEALTH } from "../health";
import { visibleJoiners } from "../permissions";
import { byUrgency, daysOverdue, dueSoon, isOverdue, outcomeProgress, overdueTasks, SURVEY_ACTIVITY, surveyOpen, thisWeek } from "../rules";
import { MEETING_KIND_LABEL, MEETING_STATUS_LABEL, findConflicts, isMissed, slotLabel, slotOf, visibleMeetings } from "../meetings";
import type { Employee, MeetingKind, Role, Snapshot, Task } from "../types";
import { joinerSummary, ownerName, PHASE_LABEL } from "../views";

export interface ToolCtx {
  snap: Snapshot;
  me: Employee;
}

export class ToolDenied extends Error {
  status = 403;
}
export class ToolInputError extends Error {
  status = 400;
}

const Scope = z.enum(["mine", "team", "org"]);

export const TOOL_SPECS = {
  get_my_tasks: {
    description: "The asking person's own tasks. For a joiner: what they should complete this week (due soon or already late), and what they are waiting on from others. For anyone else: open tasks they own for their joiners.",
    params: z.object({ week: z.boolean().default(true).describe("true = only this week (due in the next 7 days or late); false = all open tasks") }),
    roles: ["joiner", "manager", "buddy", "hr"] as Role[],
  },
  get_my_journey: {
    description: "The joiner's own 90-day journey: day, phase, progress vs expected, phase completion, outcomes, next milestone, people, surveys.",
    params: z.object({}),
    roles: ["joiner"] as Role[],
  },
  get_team_status: {
    description: "Every joiner the asking person may see (a manager's own joiners; all joiners for HR): progress, health band, overdue counts, next milestone, and who needs attention with the reasons and 1–2 actions each.",
    params: z.object({}),
    roles: ["manager", "hr"] as Role[],
  },
  get_overdue: {
    description: "Overdue tasks. scope 'mine' = tasks the person owns (a joiner: their own journey); 'team' = all joiners they may see; 'org' = whole organisation (HR only).",
    params: z.object({ scope: Scope.default("mine") }),
    roles: ["joiner", "manager", "buddy", "hr"] as Role[],
  },
  get_health: {
    description: "One joiner's health score (0–100, rules-based early-warning indicator, not a performance judgement) with every signal and its points.",
    params: z.object({ employee: z.string().min(1).describe("The joiner's name, first name or id") }),
    roles: ["manager", "hr"] as Role[],
  },
  get_bottlenecks: {
    description: "Where onboarding is stuck across the organisation: overdue work by department, by owner role, by activity and by phase, overdue compliance items, and low survey ratings with quotes.",
    params: z.object({}),
    roles: ["hr"] as Role[],
  },
  get_meetings: {
    description: "Meetings from the calendar (HR session, buddy lunch, team intro, 1:1s, Day-30/60/90 check-ins) the asking person may see: everyone the ones they attend; a manager also all their joiners'; a buddy also their buddy joiners' buddy lunches; HR everyone's. focus 'upcoming' (from today), 'all', 'missed' (day passed, not marked done) or 'conflicts' (someone double-booked). Optional: one joiner by name, one kind.",
    params: z.object({
      focus: z.enum(["upcoming", "all", "missed", "conflicts"]).default("upcoming"),
      employee: z.string().optional().describe("A joiner's name or first name"),
      kind: z.enum(["hr_session", "manager_1on1", "buddy_lunch", "buddy_coffee", "team_intro", "check_in_30", "check_in_60", "check_in_90"]).optional(),
    }),
    roles: ["joiner", "manager", "buddy", "hr"] as Role[],
  },
  search_docs: {
    description: "Search the company documents (policies, joining guides, learning paths) and the HR-approved FAQ. A question with several parts is searched part by part: each part has grounded true (with passages and their document titles) or false (with the exact if_not_grounded_say line). Answer ONLY from returned passages.",
    params: z.object({ query: z.string().min(2).max(200) }),
    roles: ["joiner", "manager", "buddy", "hr"] as Role[],
  },
} as const;

export type ToolName = keyof typeof TOOL_SPECS;
export const TOOL_NAMES = Object.keys(TOOL_SPECS) as ToolName[];

export function canUseTool(role: Role, name: string): name is ToolName {
  return name in TOOL_SPECS && TOOL_SPECS[name as ToolName].roles.includes(role);
}

export function toolsFor(role: Role): ToolName[] {
  return TOOL_NAMES.filter((n) => canUseTool(role, n));
}

/** OpenAI-style function definitions for the LLM, generated from the zod schemas. Only the role's tools. */
export function toolDefinitions(role: Role) {
  return toolsFor(role).map((name) => {
    const schema = z.toJSONSchema(TOOL_SPECS[name].params, { io: "input" }) as Record<string, unknown>;
    delete schema.$schema;
    return { type: "function" as const, function: { name, description: TOOL_SPECS[name].description, parameters: schema } };
  });
}

/** The ONLY way a tool runs: role check → input validation → rules-based result. */
export function runTool(name: string, rawArgs: unknown, ctx: ToolCtx): unknown {
  if (!(name in TOOL_SPECS)) throw new ToolInputError(`Unknown tool "${name}"`);
  if (!canUseTool(ctx.me.role, name)) throw new ToolDenied(`${name} is not available to the ${ctx.me.role} role`);
  const parsed = TOOL_SPECS[name].params.safeParse(rawArgs ?? {});
  if (!parsed.success) throw new ToolInputError(`Bad input for ${name}: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  return HANDLERS[name](ctx, parsed.data as never);
}

// ------------------------------------------------------------------ handlers
const taskView = (snap: Snapshot, t: Task) => ({
  title: t.title,
  status: isOverdue(t, snap.today) ? `overdue by ${daysOverdue(t, snap.today)} days` : t.status.replace("_", " "),
  due: formatDate(t.due_date),
  due_in_days: diffDays(snap.today, t.due_date),
  owner: ownerName(snap, t),
  mandatory: t.mandatory || t.tags.includes("compliance") || undefined,
});

const firstName = (e: Employee) => e.name.split(" ")[0];

/** The role-appropriate "that's not yours to see" line for a meeting question about someone else. */
export function outOfScope(me: Employee, who: Employee): string {
  const them = `${firstName(who)}'s`;
  if (me.role === "joiner") return `I can only see your own meetings — for ${them}, ask HR.`;
  if (me.role === "buddy") return `I can only see the meetings you attend (like your buddy lunches) — for ${them} other meetings, ask their manager or HR.`;
  if (me.role === "manager") return `I can only see your joiners' meetings and the ones you attend — for ${them}, ask HR or their manager.`;
  return `I can't see ${them} meetings.`;
}

/** Personal data about one joiner: progress, tasks, health, feedback, pulses, surveys, how they're doing. */
const PERSONAL = /\b(health|score|tasks?|overdue|late|behind|progress|feedback|pulses?|mood|surveys?|ratings?|doing|struggling|on track|journey|plan|performance|blockers?|how(?:'s| is))\b/;
/** What a buddy never gets about their joiners (the pulse card promises "Your manager and People Partner see it"). */
const NOT_FOR_BUDDY = /\b(health|score|feedback|pulses?|mood|surveys?|ratings?|performance|blockers?)\b/;
const MEETING_Q = /\b(meetings?|1:1s?|one[- ]on[- ]one|check-?ins?|calendar|double[- ]booked|reschedul\w*|postpon\w*|buddy lunch|coffee|orientation session|team intro\w*)\b/;

/**
 * A question about another joiner's personal data that the asker may not see gets a fixed, role-worded refusal —
 * before any document search or model call (meeting questions keep get_meetings' own refusal). null = in scope.
 */
export function personScopeRefusal(question: string, { snap, me }: ToolCtx): string | null {
  if (me.role === "hr") return null;
  const q = question.toLowerCase();
  if (MEETING_Q.test(q) || !PERSONAL.test(q)) return null;
  const who = snap.employees.find((e) => e.role === "joiner" && e.id !== me.id && new RegExp(`\\b${firstName(e).toLowerCase()}\\b`).test(q));
  if (!who) return null;
  const name = firstName(who);
  const mine = visibleJoiners(me, snap.employees).some((j) => j.id === who.id);
  if (me.role === "joiner") return `I can only answer about you — for ${name}, ask your manager or HR.`;
  if (me.role === "manager") return mine ? null : `I can only answer about your own joiners — for ${name}, ask HR or their manager.`;
  if (me.role === "buddy") {
    if (!mine) return `I can only answer about the joiners you buddy — for ${name}, ask their manager or HR.`;
    return NOT_FOR_BUDDY.test(q) ? `I can't share ${name}'s health, pulses or feedback — for that, ask their manager or HR.` : null;
  }
  return `I can only answer about you — for ${name}, ask your manager or HR.`;
}

const HANDLERS: { [K in ToolName]: (ctx: ToolCtx, args: z.infer<(typeof TOOL_SPECS)[K]["params"]>) => unknown } = {
  get_meetings({ snap, me }, { focus, employee, kind }) {
    // Scoped exactly like /api/state: never a meeting of someone the person may not see.
    let mine = visibleMeetings(snap, me.id);
    if (kind) mine = mine.filter((m) => m.kind === (kind as MeetingKind));
    if (employee) {
      const q = employee.trim().toLowerCase();
      const who = snap.employees.find((e) => e.role === "joiner" && (e.id === employee || e.name.toLowerCase() === q || firstName(e).toLowerCase() === q));
      const empty = { today: formatDate(snap.today), focus, meetings: [], total: 0, missed: [], conflicts: [] };
      if (!who) return { ...empty, out_of_scope: true, say: `I couldn't find a joiner called ${employee}.` };
      const theirs = mine.filter((m) => m.joiner_id === who.id);
      // Nothing visible and this person isn't entitled to all of that joiner's meetings: say so — never answer with a
      // different meeting. Decided by who may see what (canSeeMeeting's rule), not by which rows the snapshot holds,
      // so the answer is the same from the scoped /api/state snapshot the route passes as from the full database.
      const entitled = me.role === "hr" || who.id === me.id || (me.role === "manager" && who.manager_id === me.id) || (me.role === "buddy" && who.buddy_id === me.id && kind === "buddy_lunch");
      if (!theirs.length && !entitled) return { ...empty, out_of_scope: true, say: outOfScope(me, who) };
      mine = theirs;
    }
    const name = (id: string) => snap.employees.find((e) => e.id === id)?.name ?? id;
    const view = (m: (typeof mine)[number]) => ({
      joiner: name(m.joiner_id),
      title: m.title,
      kind: MEETING_KIND_LABEL[m.kind],
      when: `${slotLabel(slotOf(m))} IST`,
      where: m.link ? `${m.location} (${m.link})` : m.location,
      with: m.attendee_ids.map(name),
      status: isMissed(m, snap.today) ? "missed (not marked done)" : MEETING_STATUS_LABEL[m.status].toLowerCase(),
      // A joiner learns only that a change was asked for (visibleMeetings strips who, why and the time asked for).
      pending_move: m.request ? (me.role === "joiner" ? "time change requested — waiting for approval" : `${slotLabel(m.request.slot)} — waiting for approval`) : undefined,
      was: m.prev_slot ? slotLabel(m.prev_slot) : undefined,
    });
    const conflicts = findConflicts(me.role === "hr" ? snap.meetings ?? [] : mine).filter((c) => me.role === "hr" || c.person === me.id || mine.some((m) => c.meeting_ids.includes(m.id)));
    const list = focus === "missed" ? mine.filter((m) => isMissed(m, snap.today)) : focus === "upcoming" ? mine.filter((m) => m.date >= snap.today && m.status !== "cancelled") : mine;
    return {
      today: formatDate(snap.today),
      focus,
      meetings: (focus === "conflicts" ? [] : list).slice(0, 8).map(view),
      total: list.length,
      missed: mine.filter((m) => isMissed(m, snap.today)).map(view),
      conflicts: conflicts.map((c) => ({ person: name(c.person), when: slotLabel(c.slot), meetings: c.meeting_ids.map((id) => (snap.meetings ?? []).find((m) => m.id === id)?.title ?? id) })),
    };
  },

  get_my_tasks({ snap, me }, { week }) {
    if (me.role === "joiner") {
      const mine = snap.tasks.filter((t) => t.employee_id === me.id && t.status !== "completed");
      const scope = (week ? thisWeek(mine, snap.today) : mine).sort(byUrgency(snap.today));
      const own = scope.filter((t) => t.owner_role === "joiner");
      return {
        today: formatDate(snap.today),
        to_complete: own.map((t) => taskView(snap, t)),
        overdue_count: own.filter((t) => isOverdue(t, snap.today)).length,
        due_this_week_count: dueSoon(own, snap.today).length,
        waiting_on_others: scope.filter((t) => t.owner_role !== "joiner").map((t) => taskView(snap, t)),
      };
    }
    const visible = new Set(visibleJoiners(me, snap.employees).map((j) => j.id));
    const owned = snap.tasks.filter((t) => t.owner_id === me.id && t.status !== "completed" && (visible.has(t.employee_id) || me.role === "hr"));
    const scope = (week ? owned.filter((t) => isOverdue(t, snap.today) || diffDays(snap.today, t.due_date) <= 7) : owned).sort(byUrgency(snap.today));
    return {
      today: formatDate(snap.today),
      tasks: scope.map((t) => ({ joiner: snap.employees.find((e) => e.id === t.employee_id)?.name, ...taskView(snap, t) })),
    };
  },

  get_my_journey({ snap, me }) {
    const s = joinerSummary(snap, me);
    const survey = (kind: keyof typeof SURVEY_ACTIVITY) => {
      const answered = s.feedback.some((f) => f.kind === kind);
      return answered ? "submitted" : surveyOpen(kind, s.tasks, snap.today) ? "open now" : "not open yet";
    };
    return {
      today: formatDate(snap.today),
      journey_day: s.day,
      phase: s.phase === "done" ? "complete" : PHASE_LABEL[s.phase],
      progress_pct: s.progress,
      expected_by_today_pct: s.expected,
      phases: Object.fromEntries(Object.entries(s.phases).map(([k, v]) => [PHASE_LABEL[k as keyof typeof PHASE_LABEL], `${v.pct}% (${v.done}/${v.total})`])),
      outcomes: outcomeProgress(s.tasks).map((o) => `${o.label}: ${o.pct}%`),
      next_milestone: s.nextMilestone ? { title: s.nextMilestone.title, due: formatDate(s.nextMilestone.due_date) } : null,
      overdue_count: s.overdue.length,
      manager: s.manager?.name ?? null,
      buddy: s.buddy?.name ?? null,
      surveys: { day30: survey("day30_survey"), day90: survey("day90_survey") },
    };
  },

  get_team_status({ snap, me }) {
    const list = visibleJoiners(me, snap.employees).map((j) => joinerSummary(snap, j));
    const attention = whoNeedsAttention(list);
    return {
      today: formatDate(snap.today),
      joiners: list
        .sort((a, b) => a.health.score - b.health.score)
        .map((s) => ({
          name: s.joiner.name,
          department: s.joiner.department,
          journey_day: s.day,
          progress_pct: s.progress,
          expected_pct: s.expected,
          health: `${s.health.score} (${s.health.band.replace("_", " ")})`,
          overdue: s.overdue.length,
          overdue_mandatory: s.overdueMandatory.length,
          next_milestone: s.nextMilestone ? `${s.nextMilestone.title} · ${formatDate(s.nextMilestone.due_date)}` : null,
        })),
      needs_attention: attention.map((a) => ({ name: a.joiner.name, health: a.health.score, why: a.reason, actions: a.actions })),
      note: "Health is an early-warning indicator, not a performance judgement.",
    };
  },

  get_overdue({ snap, me }, { scope }) {
    if (scope === "org" && me.role !== "hr") throw new ToolDenied("Only HR can see organisation-wide overdue work");
    if (scope === "team" && me.role === "joiner") throw new ToolDenied("A joiner can only see their own overdue tasks");
    let tasks: Task[];
    if (scope === "mine") tasks = me.role === "joiner" ? snap.tasks.filter((t) => t.employee_id === me.id) : snap.tasks.filter((t) => t.owner_id === me.id);
    else {
      const ids = new Set(visibleJoiners(me, snap.employees).map((j) => j.id));
      tasks = snap.tasks.filter((t) => ids.has(t.employee_id));
    }
    const late = overdueTasks(tasks, snap.today).sort(byUrgency(snap.today));
    return {
      today: formatDate(snap.today),
      scope,
      count: late.length,
      mandatory_count: late.filter((t) => t.mandatory || t.tags.includes("compliance")).length,
      tasks: late.slice(0, 15).map((t) => ({ joiner: snap.employees.find((e) => e.id === t.employee_id)?.name, ...taskView(snap, t) })),
      truncated: late.length > 15 || undefined,
    };
  },

  get_health({ snap, me }, { employee }) {
    const q = employee.trim().toLowerCase();
    const visible = visibleJoiners(me, snap.employees);
    const all = snap.employees.filter((e) => e.role === "joiner");
    const match = (list: Employee[]) => list.find((e) => e.id === q || e.name.toLowerCase() === q || firstName(e).toLowerCase() === q || e.name.toLowerCase().includes(q));
    const target = match(visible);
    if (!target) {
      if (match(all)) throw new ToolDenied(`You can only see the health of your own joiners`);
      throw new ToolInputError(`No joiner called "${employee}"`);
    }
    const s = joinerSummary(snap, target);
    return {
      name: target.name,
      score: s.health.score,
      band: s.health.band.replace("_", " "),
      signals: s.health.signals.map((x) => ({ signal: x.label, points: x.points, detail: x.detail })),
      how: `100 minus the signals = score; floor ${HEALTH.FLOOR}. On track ≥ ${HEALTH.ON_TRACK_MIN}, Watch ≥ ${HEALTH.WATCH_MIN}.`,
      note: "Early-warning indicator, not a performance judgement.",
    };
  },

  get_bottlenecks({ snap }) {
    const joiners = snap.employees.filter((e) => e.role === "joiner");
    const summaries = joiners.map((j) => joinerSummary(snap, j));
    const late = summaries.flatMap((s) => s.overdue.map((t) => ({ t, s })));
    const count = <K extends string>(key: (x: (typeof late)[number]) => K) =>
      Object.entries(late.reduce<Record<string, number>>((m, x) => ((m[key(x)] = (m[key(x)] ?? 0) + 1), m), {}))
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => ({ [k]: n }));
    const byActivity = Object.entries(
      late.reduce<Record<string, Set<string>>>((m, { t, s }) => ((m[t.title] ??= new Set()).add(firstName(s.joiner)), m), {}),
    )
      .map(([title, people]) => ({ activity: title, joiners_late: people.size, who: [...people].join(", ") }))
      .sort((a, b) => b.joiners_late - a.joiners_late)
      .slice(0, 6);
    const low = snap.feedback.filter((f) => f.rating !== null && f.rating <= 2);
    return {
      today: formatDate(snap.today),
      overdue_total: late.length,
      overdue_by_department: count(({ s }) => s.joiner.department),
      overdue_by_owner: count(({ t }) => (t.owner_role === "joiner" ? "joiners themselves" : t.owner_role)),
      overdue_by_phase: count(({ t }) => PHASE_LABEL[t.phase]),
      most_late_activities: byActivity,
      compliance_overdue: late.filter(({ t }) => t.mandatory || t.tags.includes("compliance")).map(({ t, s }) => `${firstName(s.joiner)}: ${t.title} (${daysOverdue(t, snap.today)}d)`),
      low_survey_ratings: low.map((f) => ({ joiner: snap.employees.find((e) => e.id === f.employee_id)?.name, rating: f.rating, quote: f.text })),
      health_bands: {
        on_track: summaries.filter((s) => s.health.band === "on_track").length,
        watch: summaries.filter((s) => s.health.band === "watch").length,
        needs_support: summaries.filter((s) => s.health.band === "needs_support").length,
      },
    };
  },

  search_docs({ snap, me }, { query }) {
    const hr = snap.employees.find((e) => e.role === "hr");
    const mine = (d: string | null) => !d || me.role !== "joiner" || d === me.department;
    const docs = snap.documents.filter((d) => mine(d.department));
    const g = groundQuestion(docs, (snap.faq ?? []).filter((f) => mine(f.department)), query, hr ? `${hr.name} (People Partner)` : "your People Partner");
    return {
      query,
      grounded: g.grounded,
      passages: g.passages,
      if_not_grounded_say: g.if_not_grounded_say,
      // Only for a question with several parts: what each part found (an uncovered part says its own "I don't know").
      ...(g.parts.length > 1 ? { parts: g.parts.map((p) => ({ question: p.question, grounded: p.grounded, if_not_grounded_say: p.if_not_grounded_say })) } : {}),
    };
  },
};
