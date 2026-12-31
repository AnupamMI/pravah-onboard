// Journey agent: proposes plan changes (adaptive journey). The template a new joiner starts on comes from
// matchTemplate in src/lib/journey.ts.
// Reads: templates, employees, tasks, feedback. Writes: nothing — plan changes are proposals until approved.
import { expectationCandidate, planChangeCandidate, type AtRiskArm } from "../agentRules";
import type { Employee, Snapshot } from "../types";

/** `atRisk`: the intervention outcome learning chose for a joiner (default: a buddy check-in). */
export function journeyProposals(snap: Snapshot, joiners: Employee[], atRisk: (j: Employee) => AtRiskArm = () => "buddy_checkin") {
  return [...joiners.map((j) => planChangeCandidate(snap, j, atRisk(j))), ...joiners.map((j) => expectationCandidate(snap, j))].filter((c) => c !== null);
}
