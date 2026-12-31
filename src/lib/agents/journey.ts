// Journey agent: proposes plan changes (adaptive journey). The template a new joiner starts on comes from
// matchTemplate in src/lib/journey.ts.
// Reads: templates, employees, tasks, feedback. Writes: nothing — plan changes are proposals until approved.
import { expectationCandidate, planChangeCandidate } from "../agentRules";
import type { Employee, Snapshot } from "../types";

export function journeyProposals(snap: Snapshot, joiners: Employee[]) {
  return [...joiners.map((j) => planChangeCandidate(snap, j)), ...joiners.map((j) => expectationCandidate(snap, j))].filter((c) => c !== null);
}
