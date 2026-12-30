// Who sees which activity events. Pure and tested; /api/state applies it on the server, so other people's events
// never reach a browser that shouldn't have them (the Activity panel and "since your last visit" just show what came).
//   joiner  → only events about their own journey, from an allow-list (their tasks, checks, surveys, pulses, documents,
//             letters, their own Circle actions, approved changes to their plan, approved meeting moves and the notice
//             addressed to them — never a postpone request still waiting for approval). Never agent runs, proposals, HR/admin
//             actions, other people or Circle moderation.
//   manager → events about their own joiners, their own actions, and agent runs that touched their joiners.
//   buddy   → events about the joiners they buddy, and their own actions — never pulses, knowledge-check results or
//             feedback others gave (scores and ratings are for the manager and HR; src/lib/snapshotScope.ts).
//   hr      → everything.
import { visibleJoiners } from "./permissions";
import { PREJOIN_LABEL, PREJOIN_STATUS_LABEL } from "./prejoin";
import { LETTER_LABEL } from "./letters";
import { celebrationText } from "./pods";
import type { AppEvent, Employee, Snapshot } from "./types";

/** Default person per dashboard when the URL has no ?as= (the identity hook uses the same people). */
export const DEFAULT_VIEWER = { joiner: "emp_sneha", manager: "emp_ananya", hr: "emp_meera" } as const;

/** The person a page is viewed as: ?as= if given, else the dashboard's default (HR elsewhere). */
export function viewerFor(pathname: string, as: string | null | undefined): string {
  if (as) return as;
  if (pathname.startsWith("/joiner")) return DEFAULT_VIEWER.joiner;
  if (pathname.startsWith("/manager")) return DEFAULT_VIEWER.manager;
  return DEFAULT_VIEWER.hr;
}

type Ctx = Pick<Snapshot, "tasks" | "nudges">;
const after = (e: AppEvent) => (e.after ?? {}) as Record<string, unknown>;

/** Employee ids an event is about (the joiner whose journey it touches). */
export function eventSubjects(e: AppEvent, ctx: Ctx): string[] {
  const a = after(e);
  const ids = new Set<string>();
  if (typeof a.employee_id === "string") ids.add(a.employee_id);
  if (e.entity === "task") {
    const t = ctx.tasks.find((x) => x.id === e.entity_id);
    if (t) ids.add(t.employee_id);
    else if (e.entity_id.includes("__")) ids.add(e.entity_id.split("__")[0]);
  }
  if (e.entity === "nudge") {
    const n = ctx.nudges.find((x) => x.id === e.entity_id);
    if (n) ids.add(n.employee_id);
  }
  if (e.entity === "employee") ids.add(e.entity_id);
  if (e.entity === "pulse") ids.add(e.actor);
  if (e.action === "pod.milestone" && Array.isArray(a.members)) for (const m of a.members) ids.add(String(m));
  return [...ids];
}

/** Events a joiner may see about their own journey (anything else is never sent to them). */
const JOINER_ACTIONS = new Set([
  "task.status_changed",
  "task.verification_requested",
  "task.verified",
  "task.verification_rejected",
  "task.material_opened",
  "task.discussed",
  "task.added",
  "task.added_by_plan_change",
  "task.rescheduled_by_plan_change",
  "quiz.attempted",
  "quiz.reflection_added",
  "pulse.given",
  "feedback.added",
  "policy.acknowledged",
  "prejoin.document",
  "letter.issued",
  "relocation.answered",
  "pod.milestone",
  "meeting.rescheduled",
  "meeting.done",
  "meeting.notice_sent_simulated",
]);
/** Circle actions a joiner made themselves (moderation — hide / restore — is HR's and never shown). */
const JOINER_CIRCLE = new Set(["circle.profile", "circle.intro", "circle.intro_answered", "circle.post", "circle.report"]);
/** Written by the joiner themselves to count (a manager's or buddy's note about them stays with the manager). */
const OWN_ONLY = new Set(["feedback.added", "pulse.given", "relocation.answered"]);

export function joinerSees(e: AppEvent, me: string, ctx: Ctx): boolean {
  if (JOINER_CIRCLE.has(e.action)) return e.actor === me;
  // Meeting notices: a joiner sees the one addressed to them (not the copies to their manager or HR).
  if (e.action === "meeting.notice_sent_simulated") return after(e).to === me;
  if (!JOINER_ACTIONS.has(e.action)) return false;
  if (OWN_ONLY.has(e.action) && e.actor !== me) return false;
  return eventSubjects(e, ctx).includes(me);
}

/** An agent run touched these joiners: a scoped run lists them; a full run (no list) covers everyone in scope. */
function runTouches(e: AppEvent, joinerIds: Set<string>, ctx: Ctx): boolean {
  if (!joinerIds.size) return false;
  const listed = after(e).joiner_ids;
  if (Array.isArray(listed)) return listed.some((id) => joinerIds.has(String(id)));
  if (ctx.nudges.some((n) => n.run_id === e.entity_id)) return ctx.nudges.some((n) => n.run_id === e.entity_id && joinerIds.has(n.employee_id));
  return true;
}

/** The events this person may see, newest first (unknown person → none). */
/** Pulses, knowledge-check results and feedback written by others: for the joiner, their manager and HR — not the buddy. */
const buddyNeverSees = (e: AppEvent, buddyId: string) => e.entity === "pulse" || e.action.startsWith("quiz.") || (e.action === "feedback.added" && e.actor !== buddyId);

export function visibleEvents(snap: Pick<Snapshot, "events" | "employees" | "tasks" | "nudges">, viewerId: string): AppEvent[] {
  const me = snap.employees.find((e) => e.id === viewerId);
  if (!me) return [];
  if (me.role === "hr") return snap.events;
  if (me.role === "joiner") return snap.events.filter((e) => joinerSees(e, me.id, snap));
  const mine = new Set(visibleJoiners(me, snap.employees).map((j) => j.id));
  return snap.events.filter((e) => {
    if (e.action === "seed") return false;
    if (e.action === "agents.run") return me.role === "manager" && runTouches(e, mine, snap);
    if (me.role === "buddy" && buddyNeverSees(e, me.id)) return false;
    if (e.actor === me.id) return true;
    return eventSubjects(e, snap).some((id) => mine.has(id));
  });
}

const first = (snap: Pick<Snapshot, "employees">, id: string) => snap.employees.find((p) => p.id === id)?.name.split(" ")[0] ?? "Someone";
function byWhom(snap: Pick<Snapshot, "employees">, id: string, joiner: Employee | undefined): string {
  const p = snap.employees.find((x) => x.id === id);
  if (!p) return "Someone";
  if (joiner && joiner.manager_id === p.id) return "Your manager";
  if (joiner && joiner.buddy_id === p.id) return "Your buddy";
  if (p.role === "hr") return "HR";
  return p.name.split(" ")[0];
}
const SURVEY_NAME: Record<string, string> = {
  day30_survey: "Day-30 survey",
  day90_survey: "Day-90 survey",
  day60_survey: "Day-60 survey",
  week1_checkin: "Week-1 check-in",
  expectations: "expectation check",
};

/** First-person wording for the joiner's own Activity panel ("You completed Business Orientation"). */
export function joinerEventText(e: AppEvent, snap: Pick<Snapshot, "employees" | "documents">, meId: string): string {
  const a = after(e);
  const mine = e.actor === meId;
  const joiner = snap.employees.find((p) => p.id === meId);
  const who = mine ? "You" : byWhom(snap, e.actor, joiner);
  const title = String(a.title ?? "a task");
  switch (e.action) {
    case "task.status_changed":
      if (a.status === "completed") return `${who} completed ${title}`;
      if (a.status === "in_progress") return mine ? `You started ${title}` : `${who} marked ${title} in progress`;
      if (a.status === "not_needed") return `${title} is no longer needed`;
      return mine ? `You reopened ${title}` : `${who} reopened ${title}`;
    case "task.verification_requested":
      return `${mine ? "You" : who} marked ${title} done — waiting for confirmation`;
    case "task.verified":
      return `${who} confirmed ${title} — Verified`;
    case "task.verification_rejected":
      return `${who} sent ${title} back — not confirmed yet`;
    case "task.material_opened":
      return `You opened ${String(a.doc_title ?? "a document")}`;
    case "task.discussed":
      return `${who} talked through ${title} with you in a 1:1`;
    case "task.added":
      return `New on your plan: ${title}`;
    case "task.added_by_plan_change":
      return `${who} added ${title} to your plan`;
    case "task.rescheduled_by_plan_change":
      return `${who} moved a task in your plan to give you more time`;
    case "quiz.attempted":
      if (a.passed) return `Knowledge check: ${a.score}/${a.total} — passed, Verified`;
      if (!a.acknowledged && Number(a.score) / Number(a.total) >= 0.8) return `Knowledge check: ${a.score}/${a.total} — acknowledge the document to finish`;
      return `Knowledge check: ${a.score}/${a.total} — try again when ready`;
    case "quiz.reflection_added":
      return "You added a reflection after a knowledge check";
    case "pulse.given":
      return "Your 2-minute pulse was sent";
    case "feedback.added":
      return `Your ${SURVEY_NAME[String(a.kind)] ?? "answers"} ${String(a.kind) === "expectations" ? "was saved" : "was sent"}`;
    case "policy.acknowledged": {
      const doc = snap.documents.find((d) => d.id === a.doc_id);
      return `You acknowledged ${doc?.title ?? "a policy"}`;
    }
    case "prejoin.document": {
      const kind = PREJOIN_LABEL[a.kind as keyof typeof PREJOIN_LABEL] ?? "A document";
      const status = PREJOIN_STATUS_LABEL[a.status as keyof typeof PREJOIN_STATUS_LABEL] ?? String(a.status);
      return `${kind}: ${status.toLowerCase()}${mine ? "" : ` (${who})`}`;
    }
    case "letter.issued":
      return `Your ${(LETTER_LABEL[a.type as keyof typeof LETTER_LABEL] ?? "letter").toLowerCase()} was issued`;
    case "relocation.answered":
      return "You answered the moving-to-the-city questions";
    case "pod.milestone":
      return celebrationText(a.phase as Parameters<typeof celebrationText>[0]);
    case "circle.profile":
      return a.opted_in ? "You joined Joiner Circle" : "You left Joiner Circle";
    case "circle.intro":
      return `You asked for an intro to ${first(snap, e.entity_id)}`;
    case "circle.intro_answered":
      return "You answered an intro request";
    case "circle.post":
      return "You posted in Joiner Circle";
    case "circle.report":
      return "You reported a post — HR will take a look";
    default:
      return `${who}: ${e.action.replace(/[._]/g, " ")}`;
  }
}
