// Nudge agent (the Follow-up agent): finds incomplete/overdue work, the right owner and tone, and proposes
// reminders/escalations — and meeting reschedules (postponed or missed meetings, src/lib/agents/meetings.ts).
// Reads: employees, tasks, feedback, meetings. Writes: nothing — every proposal waits for a human approval.
import { nudgeCandidates, podLunchCandidates } from "../agentRules";
import type { Employee, Snapshot } from "../types";
import { rescheduleCandidates } from "./meetings";

export function nudgeProposals(snap: Snapshot, joiners: Employee[]) {
  return [...joiners.flatMap((j) => [...nudgeCandidates(snap, j), ...rescheduleCandidates(snap, j)]), ...podLunchCandidates(snap, joiners)];
}
