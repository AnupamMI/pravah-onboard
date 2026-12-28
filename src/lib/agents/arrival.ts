// Arrival & relocation proposals. Pure: snapshot + server-only inputs in, proposals out; nothing is sent or changed.
//  - Journey agent: a joiner who is relocating (or joining from outside Delhi NCR) and hasn't joined yet → propose a
//    buddy task "Call <name> before Day 1 about accommodation" (a plan change the manager approves).
//  - Follow-up agent: the arrival rule fires (late on ≥3 of the last 5 workdays in weeks 1–4 AND relocated recently
//    or a long commute) → a SUPPORTIVE check-in for the buddy to send, for approval. Never a warning or a penalty;
//    no check-in times in the proposal, the card or the draft — only that settling-in help is suggested.
import type { Candidate } from "../agentRules";
import { arrivalSignal, needsKit, type ArrivalCheckin, type RelocationAnswer } from "../arrival";
import { addDays, diffDays, formatDate } from "../dates";
import type { Employee, Snapshot } from "../types";

export interface ArrivalInput {
  relocations: RelocationAnswer[];
  checkins: ArrivalCheckin[];
}
const first = (e: Pick<Employee, "name">) => e.name.split(" ")[0];
const DEMO = "(Demo: nothing is really sent.)";
export const ARRIVAL_HELP_LABEL = "Arrival help suggested";

export function relocationCallCandidate(snap: Snapshot, joiner: Employee, answer: RelocationAnswer | null): Candidate | null {
  if (!joiner.joining_date || !needsKit(answer) || diffDays(joiner.joining_date, snap.today) >= 0) return null;
  const buddy = snap.employees.find((e) => e.id === joiner.buddy_id);
  if (!buddy) return null;
  const id = `${joiner.id}__adapt_relocation_call`;
  if (snap.tasks.some((t) => t.id === id)) return null;
  const due = addDays(joiner.joining_date, -1);
  const from = answer!.relocating ? `moving from ${answer!.current_city}` : `joining from ${answer!.current_city}`;
  const manager = snap.employees.find((e) => e.id === joiner.manager_id);
  return {
    agent: "journey",
    kind: "plan_change",
    employee_id: joiner.id,
    task_id: null,
    reason: "relocation_call",
    recipient_role: "buddy",
    recipient_id: buddy.id,
    recipient_name: buddy.name,
    summary: `${first(joiner)} is ${from} — proposing a call with ${first(buddy)} before Day 1 about accommodation`,
    signals: [{ label: answer!.relocating ? "Relocating (pre-joining answer)" : "Joining from outside Delhi NCR", value: diffDays(snap.today, joiner.joining_date), unit: "days to Day 0" }],
    trigger: "Relocation kit",
    facts: [`${joiner.name} joins on ${formatDate(joiner.joining_date)}.`, `${first(joiner)} is ${from}.`, `${first(buddy)} is the buddy.`, "The relocation guide lists areas near the office, rent ranges and the nearest metro."],
    tone: "friendly",
    template: `Hi ${first(buddy)}, ${first(joiner)} is ${from} and joins on ${formatDate(joiner.joining_date)}. Could you call them before Day 1 about where to stay — the relocation guide on their page lists areas near the office, rough rents and the nearest metro? ${manager ? `${first(manager)} approved this.` : ""} ${DEMO}`.replace(/\s+/g, " "),
    proposed_changes: [
      {
        op: "add",
        task: { id, title: `Call ${first(joiner)} before Day 1 about accommodation`, phase: "pre", owner_role: "buddy", owner_id: buddy.id, mandatory: false, tags: ["people", "relocation", "adapted"], start_date: snap.today < due ? snap.today : due, due_date: due },
        why: `${first(joiner)} is ${from}: a friendly call about where to stay, the commute and Day 1`,
      },
    ],
  };
}

export function arrivalHelpCandidate(snap: Snapshot, joiner: Employee, input: ArrivalInput): Candidate | null {
  const answer = input.relocations.find((r) => r.employee_id === joiner.id) ?? null;
  const sig = arrivalSignal(joiner, input.checkins, answer, snap.today);
  if (!sig.fires) return null;
  const buddy = snap.employees.find((e) => e.id === joiner.buddy_id);
  const hr = snap.employees.find((e) => e.role === "hr");
  const to = buddy ?? hr;
  if (!to) return null;
  const why = [sig.relocated ? "moved recently" : null, sig.longCommute ? "has a long commute" : null].filter(Boolean).join(" and ");
  return {
    agent: "nudge",
    kind: "reminder",
    employee_id: joiner.id,
    task_id: null,
    reason: "arrival_help",
    recipient_role: buddy ? "buddy" : "hr",
    recipient_id: to.id,
    recipient_name: to.name,
    summary: `${ARRIVAL_HELP_LABEL} for ${first(joiner)} — a friendly check-in from ${first(to)} about settling in`,
    boardLine: `${ARRIVAL_HELP_LABEL} for ${first(joiner)} (${why}; mornings look hard in the first weeks) — drafting a supportive check-in for ${first(to)}, no warning`,
    // Counts only (from SIMULATED check-ins); never a list of times, never a ranking.
    signals: [
      { label: "Workdays in the last 5 that started after core hours (simulated HRMS)", value: sig.late, unit: `of ${sig.of}` },
      ...(sig.relocated ? [{ label: "Relocated for this job", value: 1, unit: "yes" }] : []),
      ...(sig.longCommute ? [{ label: "Commute of an hour or more (their answer)", value: answer?.commute_minutes ?? 0, unit: "min" }] : []),
    ],
    trigger: "Arrival support",
    facts: [`${first(joiner)} is in week ${Math.ceil(Math.max(1, diffDays(joiner.joining_date!, snap.today)) / 7)} and ${why}.`, "Mornings seem hard in the first weeks.", "Offer help with the commute, the stay or the timings — never a warning about lateness."],
    tone: "friendly",
    template: `Hi ${first(to)}, ${first(joiner)} ${why} and the first weeks can be a lot. Could you check in this week — how the commute and the new place are going, and whether anything would help (a different route, the office shuttle, a later start while they settle)? This is about support, not timings. ${DEMO}`,
    proposed_changes: null,
  };
}

export function arrivalCandidates(snap: Snapshot, joiners: Employee[], input: ArrivalInput | undefined): Candidate[] {
  if (!input) return [];
  return joiners.flatMap((j) => {
    const answer = input.relocations.find((r) => r.employee_id === j.id) ?? null;
    return [relocationCallCandidate(snap, j, answer), arrivalHelpCandidate(snap, j, input)].filter((c): c is Candidate => !!c);
  });
}
