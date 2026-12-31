// "Journey map": the same 22 activities as the table (src/lib/journeyView.ts), drawn as a winding path through four
// stages named after AceVector's pillars, with four mystery boxes at milestones. Pure: rules and layout only.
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

/** prefers-reduced-motion → no pulsing marker and no box animation. */
export const mapMotion = (reduced: boolean) => ({ pulse: !reduced, boxAnimation: !reduced });

// ------------------------------------------------------------------ layout (SVG units)
export interface Pt {
  x: number;
  y: number;
}
export const DESKTOP = { W: 1000, PER_ROW: 7, ROW_H: 180, TOP: 90, LEFT: 100, TURN: 100 } as const;
/** Wide screens: rows of PER_ROW, alternating direction (a winding path). */
export function desktopPoints(n: number): { points: Pt[]; height: number } {
  const step = (DESKTOP.W - 2 * DESKTOP.LEFT) / (DESKTOP.PER_ROW - 1);
  const points = Array.from({ length: n }, (_, i) => {
    const row = Math.floor(i / DESKTOP.PER_ROW);
    const col = i % DESKTOP.PER_ROW;
    const x = DESKTOP.LEFT + (row % 2 === 0 ? col : DESKTOP.PER_ROW - 1 - col) * step;
    return { x, y: DESKTOP.TOP + row * DESKTOP.ROW_H };
  });
  return { points, height: DESKTOP.TOP + (Math.ceil(n / DESKTOP.PER_ROW) - 1) * DESKTOP.ROW_H + 110 };
}
export const MOBILE = { ROW: 72, X: 36, SWAY: 14 } as const;
/** Narrow screens: one stop per row, running down, swaying a little left and right. */
export function mobilePoints(n: number): { points: Pt[]; height: number } {
  return { points: Array.from({ length: n }, (_, i) => ({ x: MOBILE.X + (i % 2 === 0 ? -1 : 1) * MOBILE.SWAY * 0.5, y: MOBILE.ROW / 2 + i * MOBILE.ROW })), height: n * MOBILE.ROW };
}
/** Where the "You are here" pin goes: halfway along the path from the joiner's stop to the next node (lower on
 *  the turn's curve when the next node is on the next row); before the first stop, just ahead of it. */
export function herePoint(points: Pt[], at: number): Pt {
  if (at < 0) return { x: points[0].x - 50, y: points[0].y };
  const a = points[at];
  const b = points[Math.min(at + 1, points.length - 1)];
  if (a === b) return a;
  if (a.y === b.y) return { x: (a.x + b.x) / 2, y: a.y };
  // On a turn: 75 % of the way down (clear of the captions above), on the curve.
  if (a.x === b.x) return { x: a.x + (a.x > DESKTOP.W / 2 ? 1 : -1) * DESKTOP.TURN * 0.66, y: a.y + (b.y - a.y) * 0.75 };
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
/** Labels near the edges hang inwards so they stay inside the map. */
export const edgeAlign = (x: number): "start" | "center" | "end" => (x < 200 ? "start" : x > 800 ? "end" : "center");

/** A smooth path through the points: straight along a row, a rounded turn between rows. */
export function pathThrough(points: Pt[]): string {
  if (!points.length) return "";
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a.y === b.y) d += ` L ${b.x} ${b.y}`;
    else if (a.x === b.x) {
      // A row turn: leave sideways and come back, clear of the captions under the stops.
      const out = a.x > DESKTOP.W / 2 ? DESKTOP.TURN : -DESKTOP.TURN;
      d += ` C ${a.x + out} ${a.y} ${b.x + out} ${b.y} ${b.x} ${b.y}`;
    } else d += ` C ${a.x} ${a.y + (b.y - a.y) * 0.45} ${b.x} ${b.y - (b.y - a.y) * 0.45} ${b.x} ${b.y}`;
  }
  return d;
}
