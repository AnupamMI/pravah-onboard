// Journey agent: picks the template for a joiner, and proposes plan changes (adaptive journey).
// Reads: templates, employees, tasks, feedback. Writes: nothing — plan changes are proposals until approved.
import { expectationCandidate, planChangeCandidate } from "../agentRules";
import { matchTemplate } from "../journey";
import type { Employee, JourneyTemplate, Snapshot } from "../types";

export function pickTemplate(joiner: Pick<Employee, "department" | "designation">, templates: JourneyTemplate[]): JourneyTemplate {
  return matchTemplate(joiner, templates);
}

export function journeyProposals(snap: Snapshot, joiners: Employee[]) {
  return [...joiners.map((j) => planChangeCandidate(snap, j)), ...joiners.map((j) => expectationCandidate(snap, j))].filter((c) => c !== null);
}
