// Time-travel consistency. Every write is stamped with the SIMULATED date; when the clock moves back, anything
// stamped after "today" is treated as not happened yet. One pure filter, applied when the snapshot is loaded,
// so every rule, agent, assistant answer and dashboard sees the same past.
//
// What carries a simulated date:
//   feedback.created_at / tasks.completed_at   date part = simulated day (the seed and every write stamp it)
//   tasks.adapted_on (+ adapted_prev)          plan changes: added tasks disappear, moved tasks move back
//   nudges.created_on / decided_on             proposals made (or decided) later are hidden
//   agent_messages.content.on                  runs made later are hidden from the board
//   events.on_date                             activity made later is hidden
//   quiz_attempts.on_date                      knowledge-check attempts made later are hidden
//   tasks.verified_at / opened_at              evidence, opened material and reading progress from later are cleared
//   tasks.discussed_at                         a 1:1 "Discussed" tick from later is cleared
//   pulses.created_at                          a weekly pulse given later is hidden
//   anon_questions.replied_at                  an HR reply from later isn't in the public FAQ yet
//   exits.raised_on / withdrawn_on             an exit raised later isn't there yet; a later withdrawal hasn't happened
//   tasks.closed_on (+ exit_prev)              tasks an exit closed later are open again; exit tasks added later are hidden
import { meetingsAsOf } from "./meetings";
import { exitsAsOf } from "./exits";
import type { AgentMessage, AppEvent, Feedback, Nudge, QuizAttemptSummary, Snapshot, Task } from "./types";

const day = (iso: string | null | undefined) => (iso ? String(iso).slice(0, 10) : null);
const after = (d: string | null | undefined, today: string) => !!d && d > today;

/** A simulated timestamp: the simulated day with the real time of day (keeps ordering within a day). */
export function simStamp(today: string, now: Date = new Date()): string {
  return `${today}T${now.toISOString().slice(11)}`;
}

/** The task as it was on `today`, or null if it didn't exist yet. */
export function taskAsOf(t: Task, today: string): Task | null {
  let out = t;
  // Exit flow: an exit task added after today doesn't exist yet; a task an exit closed after today is still open.
  if ((t.origin === "exit" || t.origin === "policy_ack") && after(day(t.closed_on), today)) return null;
  if (t.status === "not_needed" && t.exit_prev && after(day(t.closed_on), today)) out = { ...out, status: t.exit_prev.status, closed_reason: null, closed_on: null, exit_prev: null };
  if (after(t.adapted_on, today)) {
    if (!t.adapted_prev) return null; // added by a later plan change
    out = { ...out, start_date: t.adapted_prev.start_date, due_date: t.adapted_prev.due_date, origin: "template", adapted_note: null, adapted_on: null, adapted_prev: null };
  }
  if (out.status === "completed" && after(day(out.completed_at), today)) out = { ...out, status: "not_started", completed_at: null };
  if (after(day(out.verified_at), today)) out = { ...out, verified_by: null, verified_at: null };
  if (after(day(out.opened_at), today)) {
    // A knowledge-check task only moves to In progress by opening its material, so that goes back too.
    const quiz = out.verify === "quiz" || out.verify === "quiz_ack";
    out = { ...out, opened_docs: [], opened_at: null, time_spent_s: 0, read_progress: {}, status: quiz && out.status === "in_progress" ? "not_started" : out.status };
  }
  if (after(day(out.discussed_at), today)) out = { ...out, discussed_by: null, discussed_at: null };
  // 1:1 prompts appear when the check is passed, so they go with a completion that hasn't happened yet.
  if (out.status !== "completed" && out.talk_prompts) out = { ...out, talk_prompts: null, talk_source: null, discussed_by: null, discussed_at: null };
  return out;
}

export const feedbackAsOf = (f: Feedback[], today: string) => f.filter((x) => !after(day(x.created_at), today));
export const nudgesAsOf = (n: Nudge[], today: string) => n.filter((x) => !after(x.created_on, today) && !after(x.decided_on, today));
export const messagesAsOf = (m: AgentMessage[], today: string) => m.filter((x) => !after((x.content as { on?: string }).on, today));
export const eventsAsOf = (e: AppEvent[], today: string) => e.filter((x) => !after(x.on_date, today));
export const attemptsAsOf = (a: QuizAttemptSummary[], today: string) => a.filter((x) => !after(x.on_date, today));
export const tasksAsOf = (t: Task[], today: string) => t.map((x) => taskAsOf(x, today)).filter((x): x is Task => x !== null);

export function asOf(snap: Snapshot): Snapshot {
  const today = snap.today;
  return {
    ...snap,
    tasks: tasksAsOf(snap.tasks, today),
    feedback: feedbackAsOf(snap.feedback, today),
    nudges: nudgesAsOf(snap.nudges, today),
    agent_messages: messagesAsOf(snap.agent_messages, today),
    events: eventsAsOf(snap.events, today),
    quiz_attempts: attemptsAsOf(snap.quiz_attempts ?? [], today),
    pulses: (snap.pulses ?? []).filter((p) => !after(day(p.created_at), today)),
    exits: exitsAsOf(snap.exits ?? [], today),
    policy_versions: (snap.policy_versions ?? []).filter((v) => !after(day(v.published_on), today)),
    circle_screens: (snap.circle_screens ?? []).filter((c) => !after(c.on, today)),
    meetings: meetingsAsOf(snap.meetings ?? [], today),
    prejoin_docs: (snap.prejoin_docs ?? []).filter((d) => !after(day(d.submitted_on), today)).map((d) => (after(day(d.checked_on), today) ? { ...d, status: "submitted" as const, checked_by: null, checked_on: null } : d)),
  };
}
