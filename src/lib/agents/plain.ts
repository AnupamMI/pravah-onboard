// The agent board and approval queue in plain words, for people who don't care how agents work (pure, tested).
// Nothing here decides anything: health comes from the rules (health.ts), proposals from the agents; this only
// groups, counts (always scoped to the viewer) and words them.
import { slotLabel } from "@/lib/meetings";
import { formatDate } from "../dates";
import { BAND_LABEL, type Band } from "../health";
import { joinerSummary } from "../views";
import { listText } from "../overview";
import type { Employee, Nudge, Snapshot } from "../types";
import { content, decidedFor, queueFor, runsFor, scopeIds, type RunView } from "./view";
import { closedByAgents, isAutoApproved } from "@/lib/autopilot";
import { sectionQuery } from "@/lib/sectionNav";

const first = (name: string) => name.split(" ")[0];
const person = (snap: Snapshot, id: string | null | undefined) => (id ? snap.employees.find((e) => e.id === id) : undefined);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The health bands' names, the same everywhere (BAND_LABEL): On track · Watch · Needs support. */
export const PLAIN_BAND: Record<Band, string> = BAND_LABEL;

export function bandsFor(snap: Snapshot, ids: Iterable<string>): Map<string, { band: Band; score: number }> {
  const out = new Map<string, { band: Band; score: number }>();
  for (const id of ids) {
    const j = person(snap, id);
    if (!j) continue;
    const h = joinerSummary(snap, j).health; // cached per snapshot
    out.set(id, { band: h.band, score: h.score });
  }
  return out;
}

// ------------------------------------------------------------------ urgency (queue header + grouping)
/** Urgent: an escalation, someone arriving within days (pre-joining), or a joiner in Needs support. The rest can wait. */
export function isUrgent(n: Nudge, band: Band | undefined): boolean {
  return n.kind === "escalation" || n.reason.startsWith("prejoin:") || band === "needs_support";
}

export interface QueueGroup {
  joiner: Employee;
  /** Analyst suggestions are about no one: grouped under this heading instead of a person. */
  heading?: string;
  band: Band;
  score: number;
  urgent: number;
  items: Nudge[];
}

// ------------------------------------------------------------------ queue filters (URL: ?type=…)
/** Approval-queue filters, by the agent that made the suggestion — so they match the Control Room node counts. */
export const QUEUE_FILTERS = {
  "plan-change": { label: "plan changes & 1:1s", agent: "journey" },
  messages: { label: "messages & escalations", agent: "nudge" },
  future: { label: "suggestions for future joiners", agent: "insight" },
} as const;
export type QueueFilter = keyof typeof QUEUE_FILTERS;
export const parseQueueFilter = (v: string | null | undefined): QueueFilter | null => (v && v in QUEUE_FILTERS ? (v as QueueFilter) : null);
export const matchesFilter = (n: Nudge, f: QueueFilter | null) => !f || n.agent === QUEUE_FILTERS[f].agent;

/** Approval-queue filter by joiner (URL: ?joiner=emp_sneha, or several comma-separated): set by "See them →" on the
 *  board "What your AI team found". Only ids of the joiners the viewer may see ever match (queueFor is scoped). */
export const parseJoinerFilter = (v: string | null | undefined): string[] | null => {
  const ids = (v ?? "").split(",").map((x) => x.trim()).filter((x) => /^[a-z0-9_-]+$/i.test(x));
  return ids.length ? [...new Set(ids)] : null;
};
const matchesJoiner = (n: Nudge, ids: string[] | null) => !ids || ids.includes(n.employee_id);
/** The link to the Approval queue section filtered to some joiners: switches the sidebar section (?section=approvals),
 *  keeps ?as= and the rest, drops a kind filter (?type=) so all of their suggestions show. No #hash: since the sidebar
 *  shows one section at a time, a same-page anchor can't reach a section that isn't on screen. */
export function approvalsQuery(params: URLSearchParams, joinerIds: string[]): string {
  const next = new URLSearchParams(sectionQuery(params, "approvals").slice(1));
  next.delete("type");
  next.delete("auto");
  next.set("joiner", joinerIds.join(","));
  return `?${next.toString()}`;
}

// ------------------------------------------------------------------ Autopilot run summary (URL: ?auto=approved | needs)
/** "See auto-approved" / "See what needs you" on the Autopilot summary line. */
export type AutoFilter = "approved" | "needs";
export const parseAutoFilter = (v: string | null | undefined): AutoFilter | null => (v === "approved" || v === "needs" ? v : null);
export function autoQuery(params: URLSearchParams, f: AutoFilter): string {
  const next = new URLSearchParams(sectionQuery(params, "approvals").slice(1));
  next.delete("type");
  next.delete("joiner");
  next.set("auto", f);
  return `?${next.toString()}`;
}
const autopilotSummaryText = (approved: number, needs: number) =>
  `Autopilot approved ${approved} low-risk step${approved === 1 ? "" : "s"} · ${needs} need${needs === 1 ? "s" : ""} a person`;

export interface AutopilotSummary {
  runId: string;
  /** What Autopilot approved after this run started, among the proposals this viewer decides. */
  approved: Nudge[];
  /** Open proposals waiting for a person (this viewer's queue). */
  needs: number;
  text: string;
}
/** The latest finished agent run while Autopilot is ON: what it approved and what still needs a person. Null when
 *  Autopilot is off (nothing changes then), when no run has finished, or when the run was before it was switched on. */
export function autopilotRunSummary(snap: Snapshot, me: Employee): AutopilotSummary | null {
  if (snap.autopilot?.on !== true) return null;
  const run = runsFor(snap, me).find((r) => r.end);
  if (!run) return null;
  const since = run.start.created_at;
  if (snap.autopilot.updated_at && snap.autopilot.updated_at > since) return null;
  const approved = decidedFor(snap, me).filter((n) => isAutoApproved(n) && (n.decided_at ?? "") >= since);
  const needs = queueFor(snap, me).length;
  return { runId: run.run_id, approved, needs, text: autopilotSummaryText(approved.length, needs) };
}

/** Risk list filter (URL: ?health=needs-help). */
export const HEALTH_FILTERS = { "needs-help": { label: "Needs support", band: "needs_support" } } as const;
export type HealthFilter = keyof typeof HEALTH_FILTERS;
export const parseHealthFilter = (v: string | null | undefined): HealthFilter | null => (v && v in HEALTH_FILTERS ? (v as HealthFilter) : null);

/** The viewer's open proposals grouped by joiner: groups with urgent items first, then lowest health.
 *  With a filter, only matching proposals count; `all` is the unfiltered total. */
export function queueGroups(snap: Snapshot, me: Employee, filter: QueueFilter | null = null, joiners: string[] | null = null): { groups: QueueGroup[]; urgent: number; canWait: number; total: number; all: number } {
  const everything = queueFor(snap, me);
  const queue = everything.filter((n) => matchesFilter(n, filter) && matchesJoiner(n, joiners));
  const bands = bandsFor(snap, new Set(queue.map((n) => n.employee_id)));
  const groups = new Map<string, QueueGroup>();
  for (const n of queue) {
    const j = person(snap, n.employee_id);
    if (!j) continue;
    const b = bands.get(j.id) ?? { band: "on_track" as Band, score: 100 };
    const g = groups.get(j.id) ?? { joiner: j, band: b.band, score: b.score, urgent: 0, items: [], ...(n.kind === "learning" ? { heading: "For future joiners" } : {}) };
    g.items.push(n);
    if (isUrgent(n, b.band)) g.urgent++;
    groups.set(j.id, g);
  }
  const list = [...groups.values()].sort((a, b) => Number(b.urgent > 0) - Number(a.urgent > 0) || a.score - b.score || b.items.length - a.items.length);
  const urgent = list.reduce((s, g) => s + g.urgent, 0);
  return { groups: list, urgent, canWait: queue.length - urgent, total: queue.length, all: everything.length };
}

// ------------------------------------------------------------------ board: "What your AI team found"
export type FoundLine =
  | { kind: "joiner"; joiner: Employee; band: Band; score: number; suggestions: number; text: string }
  | { kind: "on_track"; joiners: Employee[]; suggestions: number; text: string; /** on-track joiners with suggestions */ withSuggestions: string[] };

/** One line per joiner who needs attention (most urgent first), then everyone on track in one line. Scoped to the viewer. */
export function foundLines(snap: Snapshot, me: Employee): FoundLine[] {
  const ids = scopeIds(snap, me);
  const bands = bandsFor(snap, ids);
  const open = queueFor(snap, me);
  const count = (id: string) => open.filter((n) => n.employee_id === id).length;
  const joiners = [...ids].map((id) => person(snap, id)!).filter(Boolean);
  const attention = joiners
    .filter((j) => bands.get(j.id)?.band !== "on_track")
    .sort((a, b) => (bands.get(a.id)!.band === "needs_support" ? 0 : 1) - (bands.get(b.id)!.band === "needs_support" ? 0 : 1) || bands.get(a.id)!.score - bands.get(b.id)!.score);
  const lines: FoundLine[] = attention.map((j) => {
    const b = bands.get(j.id)!;
    const n = count(j.id);
    return { kind: "joiner", joiner: j, band: b.band, score: b.score, suggestions: n, text: `${first(j.name)} · ${PLAIN_BAND[b.band]} · ${n ? plural(n, "suggestion") : "nothing new to suggest"}` };
  });
  const ok = joiners.filter((j) => bands.get(j.id)?.band === "on_track").sort((a, b) => bands.get(a.id)!.score - bands.get(b.id)!.score);
  if (ok.length) {
    const n = ok.reduce((s, j) => s + count(j.id), 0);
    lines.push({ kind: "on_track", joiners: ok, suggestions: n, withSuggestions: ok.filter((j) => count(j.id) > 0).map((j) => j.id), text: `${listText(ok.map((j) => first(j.name)))} ${ok.length === 1 ? "is" : "are"} on track ✓${n ? ` · ${plural(n, "small suggestion")}` : ""}` });
  }
  return lines;
}

/** New proposals this run made for the viewer's joiners (not refreshed ones, not ones the agents closed). */
export function newInRun(snap: Snapshot, me: Employee, run: Pick<RunView, "run_id" | "start">): number {
  const ids = scopeIds(snap, me);
  return snap.nudges.filter((n) => n.run_id === run.run_id && ids.has(n.employee_id) && n.created_at >= run.start.created_at && !closedByAgents(n)).length;
}

// ------------------------------------------------------------------ "How the agents got here"
/** Words a non-technical reader shouldn't meet. Tested: no step contains them. */
export const JARGON = /\b(band|bands|trigger|triggers|recompute|llm|proposal|proposals|coordinator|agent run)\b/i;

const plainBand = (s: string) => s; // band names stay as they are: On track · Watch · Needs support
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const trimDot = (s: string) => s.trim().replace(/\.$/, "");

/** The plain steps, each with the agent it came from (run start/end and queue notes = "coordinator"). */
export interface PlainStep {
  agent: string;
  text: string;
}
export function plainStepsTagged(run: RunView, snap: Snapshot, me: Employee): PlainStep[] {
  const ids = scopeIds(snap, me);
  const out: PlainStep[] = [];
  for (const m of run.lines) {
    const c = content(m);
    const add = (text: string) => out.push({ agent: c.type === "insight_report" ? "insight" : c.type === "run_start" || c.type === "run_end" ? "coordinator" : m.from_agent, text });
    const text = trimDot(c.text ?? "");
    if (c.type === "run_start") {
      const n = c.joiner_ids ? c.joiner_ids.filter((id) => ids.has(id)).length : ids.size;
      add(`Looked at ${n === 1 ? "1 joiner" : `${n} joiners`}${me.role === "manager" ? " (yours)" : ""}`);
      continue;
    }
    if (c.type === "run_end") {
      const n = newInRun(snap, me, run);
      add(n ? `Left ${plural(n, "new suggestion")} for you to decide` : "Nothing new for you to decide");
      continue;
    }
    if (c.type === "strategy_log") {
      // HR only (audience): the probability log, one line with no names.
      add(text);
      continue;
    }
    if (c.type === "insight_report") {
      let r2: RegExpMatchArray | null;
      if (/^No new feedback since the last run/.test(text)) add("No new feedback since last time");
      else if ((r2 = text.match(/^(\d+) themes? from (\d+) feedback items/))) add(`Read ${r2[2]} pieces of feedback and found ${plural(Number(r2[1]), "recurring theme")}`);
      else if ((r2 = text.match(/^No recurring problems in (\d+) feedback items/))) add(`Read ${r2[1]} pieces of feedback — no recurring problems`);
      else add("Read the feedback");
      if (/Recurring anonymous question/.test(text)) add("Spotted an anonymous question that keeps coming back");
      continue;
    }
    let s: string | null = null;
    let r: RegExpMatchArray | null;
    if (m.from_agent === "risk") {
      if ((r = text.match(/^(.+?) is new: (.+?) \(health (\d+)\/100\)$/))) s = `${r[1]} is new — ${plainBand(r[2])} (health ${r[3]})`;
      else if ((r = text.match(/^(.+?) moved from (.+?) to (.+?) \(health (\d+)\/100\)$/))) s = `${r[1]} went from ${plainBand(r[2])} to ${plainBand(r[3])} (health ${r[4]})`;
      else if ((r = text.match(/^(.+?) is (.+?) \(health (\d+)\/100\)$/))) s = `${r[1]}'s health is ${r[3]} (${plainBand(r[2])})`;
      else if (/^No band changes/.test(text)) s = "No one's health changed since last time";
      else if ((r = text.match(/^All (\d+) joiners are On track$/))) s = `All ${r[1]} joiners are on track`;
    } else if (m.from_agent === "journey" || m.from_agent === "nudge") {
      s = text
        .replace(/^Expectation check for (.+?): gap between what .+? expects and the success measures/, "$1's expectations and success measures differ")
        .replace(/ — proposing /, " — suggested ")
        .replace(/ — drafting /, " — drafted ")
        .replace(/; escalation to (\S+) \((\d+) compliance items? > (\d+) days\)/, "; and flagged it to $1 ($2 required trainings over $3 days late)")
        .replace(/ — (pre-joining )?reminder to /, " — drafted a $1reminder to ");
    } else if (m.from_agent === "triage") {
      s = text.replace(/^Helpdesk: /, "Sorted an anonymous question: ").replace(/^…and (\d+) more helpdesk decisions?.*$/, "…and $1 more anonymous questions sorted");
    } else if (m.from_agent === "coordinator" && m.to_agent === "queue") {
      const hr = me.role === "hr"; // the counts in these lines cover every joiner; managers get them without numbers
      if ((r = text.match(/^(\d+) proposals? (?:are|is) already waiting/))) s = hr ? `${plural(Number(r[1]), "suggestion")} ${r[1] === "1" ? "was" : "were"} already waiting for a decision — nothing new to add` : "Some suggestions were already waiting for you — nothing new to add";
      else if ((r = text.match(/^(\d+) proposals? skipped — decided by a person in the last (\d+) days/))) s = `${hr ? plural(Number(r[1]), "suggestion") : "Some suggestions"} skipped — someone decided on ${r[1] === "1" && hr ? "it" : "them"} in the last ${r[2]} days`;
      else if ((r = text.match(/^Closing (\d+) proposals? that no longer appl/))) s = `${hr ? `Closed ${plural(Number(r[1]), "suggestion")}` : "Closed suggestions"} that no longer apply — the work got done`;
    } else if (m.from_agent === "coordinator" && c.limit) s = "Some steps were left out to keep this short";
    if (s && !JARGON.test(s)) add(cap(trimDot(s)));
  }
  return out;
}

/** One plain sentence per step that matters, from the run's own messages (already filtered to what the viewer may see). */
export function plainSteps(run: RunView, snap: Snapshot, me: Employee): string[] {
  return plainStepsTagged(run, snap, me).map((s) => s.text);
}

// ------------------------------------------------------------------ approve: label + effect
/** What the approve button says: the action itself. */
export function approveLabel(n: Nudge, snap: Snapshot): string {
  const joiner = person(snap, n.employee_id);
  const jf = joiner ? first(joiner.name) : "the joiner";
  if (n.kind === "plan_change") {
    const changes = n.proposed_changes ?? [];
    if (changes.some((c) => c.op === "add" && /\b1:1\b/.test(c.task.title))) return "Book 1:1";
    return changes.some((c) => c.op === "add") ? `Add to ${jf}'s plan` : `Change ${jf}'s plan`;
  }
  if (n.reason === "expectations_gap") return "Book 1:1";
  if (n.kind === "learning") return "Add to HR's action list";
  if (n.kind === "exit_action") return "Release pod seat";
  if (n.kind === "reschedule") return "Reschedule & send notices";
  const to = person(snap, n.recipient_id);
  return `Send email to ${to ? first(to.name) : n.recipient_role === "it" ? "IT" : n.recipient_role === "hr" ? "HR" : n.recipient_role}`;
}

const DEMO = "(demo — not really sent)";

/** "If you approve:" — exactly what happens, in one or two sentences. */
export function approveEffect(n: Nudge, snap: Snapshot): string {
  const joiner = person(snap, n.employee_id);
  const jf = joiner ? first(joiner.name) : "the joiner";
  const to = person(snap, n.recipient_id);
  const toName = to ? to.name : n.recipient_role === "it" ? "the IT Helpdesk" : n.recipient_role === "hr" ? "HR" : `the ${n.recipient_role}`;
  if (n.kind === "plan_change") {
    const parts = (n.proposed_changes ?? []).map((c) => {
      if (c.op === "add") {
        const owner = person(snap, c.task.owner_id);
        const title = c.task.title.replace(/\s*\((\d+) min\)$/, "").replace(/^Buddy /, "buddy ");
        const mins = /\((\d+) min\)/.exec(c.task.title)?.[1];
        return `A ${mins ? `${mins}-min ` : ""}${title.charAt(0).toLowerCase()}${title.slice(1)}${owner ? ` with ${first(owner.name)}` : ""} is added to ${jf}'s plan, due ${formatDate(c.task.due_date)}`;
      }
      if (c.op === "reschedule") return `${c.title} moves to ${formatDate(c.to.start_date)} – ${formatDate(c.to.due_date)}`;
      return `${c.title} moves to ${slotLabel(c.to)}`;
    });
    return `${parts.join(". ")}. ${jf} gets a note about it ${DEMO}.`;
  }
  if (n.kind === "reschedule") {
    const mt = meetingChange(n);
    const task = (n.proposed_changes ?? []).find((c) => c.op === "reschedule");
    if (!mt) return `A notice goes to each attendee ${DEMO}.`;
    return `The meeting moves to ${slotLabel(mt.to)}.${task && task.op === "reschedule" ? ` “${task.title}” is now due ${formatDate(task.to.due_date)}.` : ""} A notice goes to each of the ${mt.notify.length} attendees ${DEMO}.`;
  }
  if (n.kind === "learning") return "The fix goes on HR's action list for future joiners. Nothing is sent, and no person is named or flagged.";
  if (n.kind === "exit_action") return `${jf} is removed from their onboarding pod, so the seat can go to the next joiner from that week. Nothing is sent.`;
  if (n.reason === "expectations_gap") return `A note goes to ${toName} to talk about role expectations with ${jf} in the next 1:1 ${DEMO}.`;
  if (n.kind === "escalation") return `An email goes to ${toName} to follow up on ${jf}'s overdue required training ${DEMO}.`;
  return `An email goes to ${toName} ${DEMO}.`;
}

// ------------------------------------------------------------------ compact queue rows: one plain sentence + a short button
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const recipientFirst = (n: Nudge, snap: Snapshot) => {
  const to = person(snap, n.recipient_id);
  return to ? first(to.name) : n.recipient_role === "it" ? "IT" : n.recipient_role === "hr" ? "HR" : `the ${n.recipient_role}`;
};

/** "A 30-min buddy check-in with Pooja" — from a plan change's added task. */
function addedTask(c: Extract<NonNullable<Nudge["proposed_changes"]>[number], { op: "add" }>, snap: Snapshot): string {
  const mins = /\((\d+) min\)/.exec(c.task.title)?.[1];
  const title = lowerFirst(c.task.title.replace(/\s*\(\d+ min\)$/, ""));
  const owner = person(snap, c.task.owner_id);
  return `a ${mins ? `${mins}-min ` : ""}${title}${owner ? ` with ${first(owner.name)}` : ""}`;
}

/**
 * The row's one plain sentence: what approving does, to whom, with dates and day counts kept. Built from the
 * suggestion's own fields (the stored summary stays as the agents wrote it). E.g. "Escalate Sneha's 5 overdue required
 * trainings to HR (Meera)", "Remind Ananya: Manager & Buddy Calls for Sneha is 33 days late (+3 more)".
 */
export function plainTitle(n: Nudge, snap: Snapshot, me: Pick<Employee, "id">): string {
  const joiner = person(snap, n.employee_id);
  const jf = joiner ? first(joiner.name) : "the joiner";
  const to = recipientFirst(n, snap);
  if (n.kind === "escalation") {
    const count = n.signals?.items?.length || Number(/^(\d+)/.exec(n.summary)?.[1]) || 0;
    return `Escalate ${jf}'s ${count ? `${count} ` : ""}overdue required training${count === 1 ? "" : "s"} to ${n.recipient_role === "hr" ? `HR (${to})` : to}`;
  }
  if (n.kind === "plan_change" && n.proposed_changes?.length) {
    const adds = n.proposed_changes.flatMap((c) => (c.op === "add" ? [addedTask(c, snap)] : []));
    const moves = n.proposed_changes.flatMap((c) => (c.op === "reschedule" ? [`move ${c.title} to ${formatDate(c.to.start_date)}`] : []));
    if (adds.length) return `Add ${listText(adds)} to ${jf}'s plan${moves.length ? `, and ${listText(moves)}` : ""}`;
    return `${cap(listText(moves))} in ${jf}'s plan`;
  }
  if (n.kind === "reschedule") return n.summary;
  if (n.reason === "expectations_gap") {
    return n.recipient_id === me.id ? `Talk about role expectations with ${jf} in your next 1:1` : `Ask ${to} to talk about role expectations with ${jf} in their next 1:1`;
  }
  if (n.reason === "arrival_help") return `Ask ${to} to check in with ${jf} about settling in`;
  // "<what> — reminder to <name>" (overdue, policy, manager note, milestone prep, pre-joining) → "Remind <first>: <what>"
  const r = /^(.*?) — (?:pre-joining )?reminder to (.+)$/.exec(n.summary);
  if (r) {
    const what = r[1].replace(/^No /, "no ");
    return `Remind ${n.recipient_role === "joiner" ? jf : to}: ${what}`;
  }
  return n.summary.replace(/ — proposing /, ": suggest ").replace(/ — drafting /, ": ");
}

/** The row's main button — short: "Send reminder", "Send to Meera", "Add to plan", "Book 1:1". */
export function rowAction(n: Nudge, snap: Snapshot): string {
  if (n.kind === "escalation") return `Send to ${recipientFirst(n, snap)}`;
  if (n.kind === "plan_change") {
    const changes = n.proposed_changes ?? [];
    if (changes.some((c) => c.op === "add" && /\b1:1\b/.test(c.task.title))) return "Book 1:1";
    return changes.some((c) => c.op === "add") ? "Add to plan" : "Change plan";
  }
  if (n.reason === "expectations_gap") return "Book 1:1";
  if (n.kind === "learning") return "Add to HR's list";
  if (n.kind === "reschedule") return "Reschedule";
  if (n.kind === "reminder") return n.reason === "arrival_help" || n.reason.startsWith("pod_lunch:") ? "Send note" : "Send reminder";
  return approveLabel(n, snap);
}

/** "Approve all reminders for <joiner>": plain reminders only — never escalations, plan changes or 1:1 bookings. */
export const isBulkReminder = (n: Nudge) => n.kind === "reminder" && n.reason !== "expectations_gap";

/** The meeting move inside a reschedule proposal. */
export function meetingChange(n: Pick<Nudge, "proposed_changes">) {
  const c = (n.proposed_changes ?? []).find((x) => x.op === "meeting");
  return c && c.op === "meeting" ? c : null;
}

/** "Needs approval from HR" (or the manager's name) when `me` asked for this reschedule — no self-approval. */
export function needsOtherApprover(n: Nudge, snap: Snapshot, me: Employee): string | null {
  if (n.kind !== "reschedule" || meetingChange(n)?.requested_by !== me.id) return null;
  const who = n.recipient_id ? snap.employees.find((e) => e.id === n.recipient_id) : undefined;
  return `Needs approval from ${!who || who.role === "hr" ? "HR" : who.name}`;
}
