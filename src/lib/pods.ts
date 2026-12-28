// Onboarding pods — cooperative, never competitive. Pure rules.
// Pods of 2–3 joiners who started in the same week (within POD.WINDOW_DAYS of the first member), preferring
// different departments. A pod milestone is shared: it happens only when EVERY member has finished a phase.
// Nothing here ranks or compares people: there is no per-member score in any pod view, and pods are listed by
// joining date, never by completion.
import { addDays, diffDays, formatDate } from "./dates";
import type { AppEvent, Employee, Phase, PodMember, Task } from "./types";

export const POD = {
  /** Same joining week: within this many days of the pod's first member. */
  WINDOW_DAYS: 6,
  MAX_SIZE: 3,
  /** A celebration shows on the dashboard for this many days after the milestone. */
  CELEBRATE_DAYS: 14,
} as const;

export const POD_PHASE_LABEL: Record<Phase, string> = { pre: "Pre-joining", onboarding: "Days 1–30", post: "Days 30–90" };

export interface Pod {
  id: string;
  name: string;
  members: Employee[];
}

const byDate = (a: Employee, b: Employee) => String(a.joining_date).localeCompare(String(b.joining_date)) || a.id.localeCompare(b.id);
export const podIdFor = (founder: Employee, taken: Set<string>) => {
  const base = `pod_${String(founder.joining_date).replace(/-/g, "")}`;
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}_${i}`;
  return id;
};

/** Group joiners into pods by joining week, preferring a mix of departments. Deterministic. */
export function groupPods(joiners: Employee[]): { pod_id: string; members: Employee[] }[] {
  const left = joiners.filter((j) => j.role === "joiner" && j.joining_date).sort(byDate);
  const out: { pod_id: string; members: Employee[] }[] = [];
  const taken = new Set<string>();
  while (left.length) {
    const founder = left.shift()!;
    const members = [founder];
    const near = left.filter((j) => diffDays(founder.joining_date!, j.joining_date!) <= POD.WINDOW_DAYS);
    while (members.length < POD.MAX_SIZE && near.length) {
      // Prefer someone from a department the pod doesn't have yet, then the earliest joiner.
      near.sort((a, b) => Number(members.some((m) => m.department === a.department)) - Number(members.some((m) => m.department === b.department)) || byDate(a, b));
      const next = near.shift()!;
      members.push(next);
      left.splice(left.indexOf(next), 1);
    }
    const pod_id = podIdFor(founder, taken);
    taken.add(pod_id);
    out.push({ pod_id, members });
  }
  return out;
}

/** Pod for one new joiner (HR's "Add new joiner"): an existing pod from the same week with room, else a new one. */
export function assignPod(joiner: Employee, memberships: PodMember[], employees: Employee[]): string {
  const pods = podsOf(memberships.filter((m) => !m.opted_out), employees);
  const fits = pods
    .filter((p) => p.members.length < POD.MAX_SIZE && p.members[0].joining_date && joiner.joining_date && Math.abs(diffDays(p.members[0].joining_date, joiner.joining_date)) <= POD.WINDOW_DAYS)
    .sort((a, b) => Number(a.members.some((m) => m.department === joiner.department)) - Number(b.members.some((m) => m.department === joiner.department)) || a.members.length - b.members.length);
  if (fits.length) return fits[0].id;
  return podIdFor(joiner, new Set(memberships.map((m) => m.pod_id)));
}

/** Active pods with their members (joining order), named by the first member's joining week. */
export function podsOf(memberships: PodMember[], employees: Employee[]): Pod[] {
  const byPod = new Map<string, Employee[]>();
  for (const m of memberships) {
    if (m.opted_out) continue;
    const e = employees.find((x) => x.id === m.employee_id && x.role === "joiner");
    if (e) byPod.set(m.pod_id, [...(byPod.get(m.pod_id) ?? []), e]);
  }
  return [...byPod]
    .map(([id, members]) => {
      const sorted = members.sort(byDate);
      return { id, name: `Pod of ${formatDate(sorted[0].joining_date ?? "")}`, members: sorted };
    })
    .sort((a, b) => byDate(a.members[0], b.members[0]));
}

export const podOf = (pods: Pod[], employeeId: string) => pods.find((p) => p.members.some((m) => m.id === employeeId)) ?? null;

/** Has this person finished every task of the phase? Returns the day the last one was completed. */
export function phaseDoneOn(tasks: Task[], employeeId: string, phase: Phase): string | null {
  const mine = tasks.filter((t) => t.employee_id === employeeId && t.phase === phase);
  if (!mine.length || mine.some((t) => t.status !== "completed" || !t.completed_at)) return null;
  return mine.map((t) => t.completed_at!.slice(0, 10)).sort().at(-1)!;
}

export interface PodMilestone {
  pod_id: string;
  phase: Phase;
  /** The day the last member finished. */
  date: string;
  member_ids: string[];
}

/**
 * Shared milestones: a phase every member of a pod (2+ members) has finished. A pod of one has none.
 * `exited`: joiners leaving or not joining. They are left out of the calculation, so a leaver's closed tasks never
 * block the rest of the pod (the pod still counts as a pod: its remaining members reach milestones together).
 */
export function podMilestones(pods: Pod[], tasks: Task[], exited: Set<string> = new Set()): PodMilestone[] {
  const out: PodMilestone[] = [];
  for (const p of pods) {
    if (p.members.length < 2) continue;
    const active = p.members.filter((m) => !exited.has(m.id));
    if (!active.length) continue;
    for (const phase of ["pre", "onboarding", "post"] as Phase[]) {
      const days = active.map((m) => phaseDoneOn(tasks, m.id, phase));
      if (days.every(Boolean)) out.push({ pod_id: p.id, phase, date: (days as string[]).sort().at(-1)!, member_ids: active.map((m) => m.id) });
    }
  }
  return out;
}

export const milestoneKey = (m: Pick<PodMilestone, "pod_id" | "phase">) => `${m.pod_id}:${m.phase}`;

/** Milestones reached but not yet logged (the server logs each once as a `pod.milestone` event). */
export function newPodMilestones(pods: Pod[], tasks: Task[], events: Pick<AppEvent, "action" | "entity_id">[], exited: Set<string> = new Set()): PodMilestone[] {
  const logged = new Set(events.filter((e) => e.action === "pod.milestone").map((e) => e.entity_id));
  return podMilestones(pods, tasks, exited).filter((m) => !logged.has(milestoneKey(m)));
}

/** Logged milestones for a pod (from the events, so time travel hides later ones). */
export function loggedMilestones(events: AppEvent[], podId: string): { phase: Phase; on: string }[] {
  return events
    .filter((e) => e.action === "pod.milestone" && e.entity_id.startsWith(`${podId}:`))
    .map((e) => ({ phase: e.entity_id.split(":")[1] as Phase, on: String(e.on_date ?? e.at).slice(0, 10) }));
}

/** The celebration line members see. */
export const celebrationText = (phase: Phase) => `Your pod completed ${POD_PHASE_LABEL[phase]} together`;

export const recentCelebration = (events: AppEvent[], podId: string, today: string) =>
  loggedMilestones(events, podId).filter((m) => m.on <= today && m.on >= addDays(today, -POD.CELEBRATE_DAYS)).sort((a, b) => b.on.localeCompare(a.on))[0] ?? null;

/** HR view: pod-level only — members' names and teams, and which phases the pod completed together. No per-person numbers. */
export interface PodSummary {
  id: string;
  name: string;
  size: number;
  members: { id: string; name: string; department: string; designation: string }[];
  phases: { phase: Phase; label: string; together: boolean; on: string | null }[];
}
export function podSummaries(pods: Pod[], events: AppEvent[]): PodSummary[] {
  return pods.map((p) => {
    const logged = loggedMilestones(events, p.id);
    return {
      id: p.id,
      name: p.name,
      size: p.members.length,
      members: p.members.map((m) => ({ id: m.id, name: m.name, department: m.department, designation: m.designation })),
      phases: (["pre", "onboarding", "post"] as Phase[]).map((phase) => {
        const hit = logged.find((l) => l.phase === phase);
        return { phase, label: POD_PHASE_LABEL[phase], together: !!hit, on: hit?.on ?? null };
      }),
    };
  });
}

export const SOLO_POD_TEXT = "No other joiners started the same week, so this pod has just you for now — HR adds the next joiner from your week.";
