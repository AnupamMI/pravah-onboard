// "Journey map": the same 22 activities as the table (src/lib/journeyView.ts), in four stages named after AceVector's
// pillars, with four mystery boxes at milestones. Pure rules; the world map's layout is in src/lib/worldMap.ts.
// No points, scores or comparison between joiners: every state comes from this joiner's own tasks.
import { ACTIVITY_KEYS, type ActivityKey } from "@/data/plan";
import type { JourneyRow } from "./journeyView";

export const MAP_STAGES: { id: "pre" | "m1" | "m2" | "m3"; label: string; keys: ActivityKey[] }[] = [
  { id: "pre", label: "Pre-joining camp", keys: ["joining_docs", "welcome_email", "manager_brief", "success_measures", "mgr_buddy_calls", "readiness"] },
  { id: "m1", label: "Month 1 · Understand & Connect", keys: ["welcome_essentials", "business_orientation", "workspace_setup", "buddy_lunch", "support_directory", "posh_pii", "job_training", "kra", "role_shadowing", "functional_overview", "cohort_ceo", "go_live"] },
  { id: "m2", label: "Month 2 · Build", keys: ["survey30", "skip_level"] },
  { id: "m3", label: "Month 3 · Contribute", keys: ["milestone90", "survey90"] },
];

export type StopState = "verified" | "completed" | "in_progress" | "overdue" | "not_started" | "ahead";
export const STOP_LABEL: Record<StopState, string> = {
  verified: "Completed · verified",
  completed: "Completed",
  in_progress: "In progress",
  overdue: "Overdue",
  not_started: "Not started",
  ahead: "Coming up",
};

/** A stop's state from the joiner's task: overdue wins; not started and not yet open = "ahead" (faded). */
export function stopState(row: Pick<JourneyRow, "status" | "start_date">, today: string): StopState {
  const s = row.status;
  if (s.kind === "completed") return s.verified ? "verified" : "completed";
  if (s.overdue) return "overdue";
  if (s.kind === "in_progress") return "in_progress";
  if (s.kind === "not_needed") return "completed";
  return row.start_date && row.start_date > today ? "ahead" : "not_started";
}

export type BoxReward = "tip" | "kit" | "cohort" | "certificate";
export interface MapBox {
  id: "pre" | "d30" | "d45" | "d90";
  label: string;
  /** The stop it follows on the path. */
  after: ActivityKey;
  /** Opens when every one of these is completed (or not needed): all activities up to the milestone. */
  requires: ActivityKey[];
  reward: BoxReward;
}
const upTo = (key: ActivityKey) => ACTIVITY_KEYS.slice(0, ACTIVITY_KEYS.indexOf(key) + 1) as ActivityKey[];
export const MAP_BOXES: MapBox[] = [
  { id: "pre", label: "End of pre-joining", after: "readiness", requires: upTo("readiness"), reward: "tip" },
  { id: "d30", label: "Day 30 · Go-live", after: "go_live", requires: upTo("go_live"), reward: "kit" },
  { id: "d45", label: "Day 45", after: "skip_level", requires: upTo("skip_level"), reward: "cohort" },
  { id: "d90", label: "Day 90", after: "milestone90", requires: upTo("milestone90"), reward: "certificate" },
];

/** Whether a box is open, and what's still missing (titles, in plan order). */
export function boxState(box: MapBox, rows: Pick<JourneyRow, "key" | "title" | "status">[]): { open: boolean; missing: string[] } {
  const missing = box.requires
    .map((k) => rows.find((r) => r.key === k))
    .filter((r) => !r || (r.status.kind !== "completed" && r.status.kind !== "not_needed"))
    .map((r) => r?.title ?? "an activity");
  return { open: missing.length === 0, missing };
}

export type MapNode = { kind: "stop"; key: ActivityKey; stage: string } | { kind: "box"; box: MapBox; stage: string } | { kind: "finish"; stage: string };
/** The path's nodes in order: 22 stops, a box after each milestone stop, then the Day-90 finish flag. */
export function mapNodes(): MapNode[] {
  const out: MapNode[] = [];
  for (const st of MAP_STAGES)
    for (const key of st.keys) {
      out.push({ kind: "stop", key, stage: st.id });
      const box = MAP_BOXES.find((b) => b.after === key);
      if (box) out.push({ kind: "box", box, stage: st.id });
    }
  out.push({ kind: "finish", stage: "m3" });
  return out;
}

/** "You are here": the node the marker follows — the last stop that has started by the joiner's day (-1 = before the
 *  first stop). Boxes and the finish flag never hold the marker. */
export function hereAfter(nodes: MapNode[], rows: Pick<JourneyRow, "key" | "start_day">[], day: number): number {
  let at = -1;
  nodes.forEach((n, i) => {
    if (n.kind !== "stop") return;
    const r = rows.find((x) => x.key === n.key);
    if (r && r.start_day <= day) at = i;
  });
  return at;
}

/** Joiners open on the map; managers and HR on the table. The choice is remembered per context. */
export const journeyViews = (self: boolean): readonly ["map", "table"] | readonly ["table", "map"] => (self ? (["map", "table"] as const) : (["table", "map"] as const));
export const journeyViewKey = (self: boolean) => (self ? "pravah.journey.view" : "pravah.journey.view.others");

/** A point on a map picture (the world map's coordinates live in src/lib/worldMap.ts). */
export interface Pt {
  x: number;
  y: number;
}
