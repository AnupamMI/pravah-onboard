// What /api/state sends each person. Pure and tested: the server scopes the snapshot before it leaves, so a browser
// never receives rows the person isn't allowed to see (the UI's own filters stay as a second line).
//   joiner  → only their own tasks, feedback (incl. notes written to them), knowledge checks, pulses, pre-joining
//             documents, exit record, pod, and proposals addressed to them. No agent messages, no proposals addressed
//             to their manager or HR about them, nothing about other joiners.
//   manager → the same for their own joiners (+ tasks they own); proposals about their joiners; agent-board lines the
//             board would show them (src/lib/agents/view.ts canSee).
//   buddy   → the joiners they buddy (+ tasks they own) and only the buddy notes they wrote themselves; no other
//             feedback, no pulses (the pulse card promises "Your manager and People Partner see it"), no knowledge-check
//             attempts, no proposals or agent lines. The buddy page shows none of these, and Ask Pravah's tools run on
//             this same scoped snapshot (src/app/api/assistant/route.ts), so the two can't drift.
//   meetings: everyone the ones they attend; a manager also all their joiners'; a buddy also their buddy joiners' buddy
//             lunches; HR all (canSeeMeeting in src/lib/meetings.ts).
//   hr      → everything.
// Shared reference data stays for everyone: people directory, templates, documents, policy versions, the public FAQ.
import { canSee, scopeIds } from "./agents/view";
import { visibleEvents } from "./eventScope";
import { visibleMeetings } from "./meetings";
import { visibleJoiners } from "./permissions";
import type { Snapshot } from "./types";

export type ScopedSnapshot = Snapshot & { stamp: string | null };

export function scopeSnapshot(full: Snapshot, viewerId: string): ScopedSnapshot {
  const stamp = full.events[0]?.id ?? null; // change marker only: the newest event id, no content
  const me = full.employees.find((e) => e.id === viewerId);
  if (me?.role === "hr") return { ...full, stamp };

  const mine = new Set(me ? (me.role === "joiner" ? [me.id] : visibleJoiners(me, full.employees).map((j) => j.id)) : []);
  const about = <T extends { employee_id: string }>(rows: T[]) => rows.filter((r) => mine.has(r.employee_id));
  const podIds = new Set((full.pods ?? []).filter((p) => mine.has(p.employee_id)).map((p) => p.pod_id));
  const isJoiner = me?.role === "joiner";
  const isBuddy = me?.role === "buddy";

  return {
    ...full,
    stamp,
    tasks: full.tasks.filter((t) => mine.has(t.employee_id) || (!!me && !isJoiner && t.owner_id === me.id)),
    feedback: isBuddy ? about(full.feedback).filter((f) => f.kind === "buddy_note" && f.author_id === me.id) : about(full.feedback),
    quiz_attempts: isBuddy ? [] : about(full.quiz_attempts),
    pulses: isBuddy ? [] : about(full.pulses),
    prejoin_docs: about(full.prejoin_docs ?? []),
    exits: about(full.exits ?? []),
    pods: (full.pods ?? []).filter((p) => podIds.has(p.pod_id)),
    nudges: !me
      ? []
      : isJoiner
        ? full.nudges.filter((n) => n.employee_id === me.id && (n.recipient_id === me.id || (n.recipient_id === null && n.recipient_role === "joiner")))
        : me.role === "manager"
          ? full.nudges.filter((n) => mine.has(n.employee_id))
          : [],
    agent_messages: me?.role === "manager" ? (() => {
      const ids = scopeIds(full, me);
      return full.agent_messages.filter((m) => canSee(m, me, ids));
    })() : [],
    circle_screens: [],
    meetings: visibleMeetings(full, viewerId),
    events: me ? visibleEvents(full, me.id) : [],
  };
}
