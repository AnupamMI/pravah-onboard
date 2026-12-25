// Nudge agent: finds incomplete/overdue work, the right owner and tone, and proposes reminders/escalations.
// Reads: employees, tasks, feedback. Writes: nothing — every reminder is a proposal until a human approves it.
import { nudgeCandidates, podLunchCandidates } from "../agentRules";
import type { Employee, Snapshot } from "../types";

export function nudgeProposals(snap: Snapshot, joiners: Employee[]) {
  return [...joiners.flatMap((j) => nudgeCandidates(snap, j)), ...podLunchCandidates(snap, joiners)];
}
