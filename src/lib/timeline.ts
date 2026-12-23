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
import type { AgentMessage, AppEvent, Feedback, Nudge, Snapshot, Task } from "./types";

const day = (iso: string | null | undefined) => (iso ? String(iso).slice(0, 10) : null);
const after = (d: string | null | undefined, today: string) => !!d && d > today;

/** A simulated timestamp: the simulated day with the real time of day (keeps ordering within a day). */
export function simStamp(today: string, now: Date = new Date()): string {
  return `${today}T${now.toISOString().slice(11)}`;
}

/** The task as it was on `today`, or null if it didn't exist yet. */
export function taskAsOf(t: Task, today: string): Task | null {
  let out = t;
  if (after(t.adapted_on, today)) {
    if (!t.adapted_prev) return null; // added by a later plan change
    out = { ...out, start_date: t.adapted_prev.start_date, due_date: t.adapted_prev.due_date, origin: "template", adapted_note: null, adapted_on: null, adapted_prev: null };
  }
  if (out.status === "completed" && after(day(out.completed_at), today)) out = { ...out, status: "not_started", completed_at: null };
  return out;
}

export const feedbackAsOf = (f: Feedback[], today: string) => f.filter((x) => !after(day(x.created_at), today));
export const nudgesAsOf = (n: Nudge[], today: string) => n.filter((x) => !after(x.created_on, today) && !after(x.decided_on, today));
export const messagesAsOf = (m: AgentMessage[], today: string) => m.filter((x) => !after((x.content as { on?: string }).on, today));
export const eventsAsOf = (e: AppEvent[], today: string) => e.filter((x) => !after(x.on_date, today));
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
  };
}
